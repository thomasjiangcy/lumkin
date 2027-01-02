import { createServer } from "node:http";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { readSettings } from "#settings.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { calls, startEmulator } from "./emulator.ts";
import { TestServer } from "./machine-server.ts";

const openAiModels = {
  data: [
    { id: "small-one", created: 1 },
    { id: "gpt-6.2-sol", created: 2 },
  ],
};
const anthropicModels = {
  data: [
    {
      id: "claude-sonnet-5-6",
      display_name: "Claude Sonnet 5.6",
      capabilities: {
        effort: {
          supported: true,
          low: { supported: true },
          medium: { supported: true },
          high: { supported: false },
          xhigh: null,
        },
      },
    },
    { id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5", capabilities: null },
  ],
};

const providerWith = (models: object) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ readonly url: string; readonly close: () => void }>((resolve) => {
          const server = createServer((request, response) => {
            const signedIn =
              request.headers["x-api-key"] === "key" ||
              request.headers.authorization === "Bearer key";
            const found = request.url?.startsWith("/v1/models") === true && signedIn;

            response.writeHead(found ? 200 : 401, { "content-type": "application/json" });
            response.end(JSON.stringify(found ? models : {}));
          });

          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address !== null ? address.port : 0;

            resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
          });
        }),
    ),
    ({ close }) => Effect.sync(close),
  );

const get = (path: string) =>
  HttpClient.get(path).pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(Schema.Unknown)));
const post = (path: string, body: object) =>
  HttpClientRequest.post(path).pipe(
    HttpClientRequest.bodyJsonUnsafe(body),
    HttpClient.execute,
    Effect.map((response) => response.status),
  );

const Lumkin = SignedInAsOwner.pipe(Layer.provideMerge(TestServer));

it.live("lists the models of each connected provider, and says when it couldn't", () =>
  Effect.gen(function* () {
    const openAi = yield* providerWith(openAiModels);
    const anthropic = yield* providerWith(anthropicModels);

    expect(yield* get("/models")).toEqual({ main: null, images: null, connected: [] });
    expect(yield* get("/models/available")).toEqual([]);

    yield* post("/connections/openai", { url: `${openAi.url}/v1`, key: "key" });
    yield* post("/connections/anthropic", { url: anthropic.url, key: "key" });

    expect(yield* get("/models/available")).toEqual([
      {
        provider: "anthropic_api",
        models: [
          {
            name: "claude-sonnet-5-6",
            label: "Claude Sonnet 5.6",
            usualEffort: "medium",
            efforts: ["low", "medium"],
          },
          {
            name: "claude-haiku-5-5",
            label: "Claude Haiku 5.5",
            usualEffort: null,
            efforts: null,
          },
        ],
        images: [],
      },
      {
        provider: "openai_api",
        models: [
          { name: "gpt-6.2-sol", label: "gpt-6.2-sol", usualEffort: "low", efforts: null },
          { name: "small-one", label: "small-one", usualEffort: null, efforts: null },
        ],
        images: [],
      },
    ]);

    yield* post("/connections/openai", { url: `${openAi.url}/v1`, key: "old" });

    expect(yield* get("/models/available")).toMatchObject([
      { provider: "anthropic_api" },
      { provider: "openai_api", models: null },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Lumkin)),
);

it.live("changes the provider, model and effort together, once the model has answered", () =>
  Effect.gen(function* () {
    const openAi = yield* startEmulator([{ id: "ok", reply: [{ type: "text", text: "Ok." }] }]);
    const claude = yield* startEmulator([
      { id: "gone", match: { model: "claude-gone" }, error: { status: 404, message: "No." } },
      { id: "ok", reply: [{ type: "text", text: "Ok." }] },
    ]);
    const chosen = Effect.map(readSettings(), (all) => [
      all["model.provider"],
      all["model.name"],
      all["model.reasoning_effort"],
    ]);

    yield* post("/connections/openai", { url: `${openAi.url}/v1`, key: "key" });
    expect(yield* get("/models")).toMatchObject({
      main: { provider: "openai_api", name: "gpt-6.2-sol", effort: "low" },
      connected: ["openai_api"],
    });

    const opus = { provider: "anthropic_api", name: "claude-opus-5-6", effort: "high" };
    expect(yield* post("/models", opus)).toBe(422);

    yield* post("/connections/anthropic", { url: claude.url, key: "key" });
    expect(yield* post("/models", { ...opus, name: "claude-gone" })).toBe(422);
    expect(yield* chosen).toEqual(["openai_api", "", ""]);

    expect(yield* post("/models", opus)).toBe(204);
    expect(yield* chosen).toEqual(["anthropic_api", "claude-opus-5-6", "high"]);
    expect((yield* calls(claude.url)).at(-1)).toMatchObject({ model: "claude-opus-5-6" });
    expect(yield* get("/models")).toMatchObject({
      main: {
        provider: "anthropic_api",
        name: "claude-opus-5-6",
        effort: "high",
        model: { label: "Claude Opus 5.6" },
      },
    });

    const asked = (yield* calls(claude.url)).length;
    expect(yield* post("/models", opus)).toBe(204);
    expect(yield* calls(claude.url)).toHaveLength(asked);

    const sonnet = { provider: "anthropic_api", name: "claude-sonnet-5-6", effort: "medium" };
    expect(yield* post("/models", sonnet)).toBe(204);
    expect(yield* chosen).toEqual(["anthropic_api", "claude-sonnet-5-6", ""]);
  }).pipe(Effect.scoped, Effect.provide(Lumkin)),
);
