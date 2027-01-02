import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { expect, it } from "@effect/vitest";
import { Effect, Redacted } from "effect";

import { OpenAiApi } from "#connections/openai-api.ts";
import { openAiImages, pixels } from "#images/openai.ts";
import { inNewDataDirectory, serverDatabase } from "./new-database.ts";

const openAi = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        readonly url: string;
        readonly asked: ReadonlyArray<object>;
        readonly close: () => void;
      }>((resolve) => {
        const asked: Array<object> = [];
        const server = createServer(async (request, response) => {
          const body = request.method === "POST" ? JSON.parse(await text(request)) : {};
          const refused = body.prompt === "Please refuse.";

          asked.push({ to: request.url, key: request.headers.authorization, ...body });
          response.writeHead(refused ? 400 : 200, { "content-type": "application/json" });
          response.end(
            JSON.stringify(
              request.method === "GET"
                ? {
                    data: [
                      { id: "gpt-image-2.5-sunburst", created: 1 },
                      { id: "gpt-image-2.6-sunburst", created: 2 },
                      { id: "gpt-image-2.6-sunburst-2026-12-01", created: 2 },
                      { id: "gpt-6.2-sol", created: 3 },
                    ],
                  }
                : refused
                  ? { error: { code: "moderation_blocked", message: "It isn't allowed." } }
                  : { data: [{ b64_json: Buffer.from("an image").toString("base64") }] },
            ),
          );
        });

        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;

          resolve({ url: `http://127.0.0.1:${port}`, asked, close: () => server.close() });
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

const wanted = { prompt: "A fox.", from: [], aspectRatio: undefined, size: undefined };

it.live("generates and changes images with an OpenAI key", () =>
  Effect.gen(function* () {
    const { url, asked } = yield* openAi;
    const { connect } = yield* OpenAiApi;
    const fox = { mediaType: "image/png", data: Buffer.from("fox") };

    yield* connect({ url, key: Redacted.make("good") });

    expect(yield* openAiImages.list).toEqual([
      { name: "gpt-image-2.6-sunburst" },
      { name: "gpt-image-2.5-sunburst" },
    ]);
    const image = yield* openAiImages.generate("gpt-image-2.6-sunburst", wanted);
    expect(Buffer.from(image).toString()).toBe("an image");
    yield* openAiImages.generate("gpt-image-2.6-sunburst", {
      ...wanted,
      from: [fox],
      aspectRatio: "16:9",
      size: "4K",
    });

    const sent = {
      key: "Bearer good",
      model: "gpt-image-2.6-sunburst",
      prompt: "A fox.",
      output_format: "png",
    };
    expect(asked.slice(1)).toEqual([
      { ...sent, to: "/images/generations", size: "auto" },
      {
        ...sent,
        to: "/images/edits",
        size: "3840x2160",
        images: [{ image_url: `data:image/png;base64,${fox.data.toString("base64")}` }],
      },
    ]);
    expect(
      yield* Effect.flip(
        openAiImages.generate("gpt-image-2.6-sunburst", { ...wanted, prompt: "Please refuse." }),
      ),
    ).toMatchObject({ why: "OpenAI refused: It isn't allowed." });
  }).pipe(Effect.scoped, Effect.provide(inNewDataDirectory(serverDatabase()))),
);

it.live("generates images only on OpenAI's own address", () =>
  Effect.gen(function* () {
    const { connect } = yield* OpenAiApi;

    expect(yield* openAiImages.isReady).toBe(false);
    yield* connect({ url: "https://gateway.example.com/v1", key: Redacted.make("key") });
    expect(yield* openAiImages.isReady).toBe(false);
    yield* connect({ key: Redacted.make("key") });
    expect(yield* openAiImages.isReady).toBe(true);
  }).pipe(Effect.provide(inNewDataDirectory(serverDatabase()))),
);

it.each([
  [undefined, undefined, "auto"],
  ["1:1", undefined, "1024x1024"],
  ["3:2", undefined, "1248x832"],
  ["9:16", "2K", "1536x2720"],
  ["1:1", "4K", "2880x2880"],
  [undefined, "2K", "2048x2048"],
] as const)("asks for %s at %s as %s", (aspectRatio, size, expected) => {
  expect(pixels({ aspectRatio, size })).toBe(expected);
});
