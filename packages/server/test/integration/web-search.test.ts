import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Predicate, Redacted, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

import { Connection } from "@lumkin/api";
import { Parallel } from "#connections/parallel.ts";
import { readEvents } from "#thread/events.ts";
import { mainThread } from "#thread/threads.ts";
import { none } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { ranOutMessage } from "#search/connected.ts";
import { Search } from "#search/search.ts";
import { Server } from "#server.ts";
import { askedResult } from "#thread/calls.ts";
import { searchConnectedResult } from "#thread/answers.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { AskOwner, ToolFailed } from "#tools/tool.ts";
import { webSearch } from "#tools/web-search.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { ConnectedToEmulator, startEmulator } from "./emulator.ts";
import { startMcpServer } from "./mcp-server.ts";
import { startPlatform } from "./parallel/platform.ts";
import { inNewDataDirectory, NewDatabase, searchAt, ServerDatabase } from "./new-database.ts";

const spec = fileURLToPath(new URL("parallel/openapi.json", import.meta.url));
const steady = createRequire(import.meta.url).resolve("@stdy/cli/steady.js");

const freePort = Effect.promise(
  () =>
    new Promise<number>((found) => {
      const server = createServer();
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        server.close(() => found(port));
      });
    }),
);

const startParallel = Effect.gen(function* () {
  const port = yield* freePort;
  const url = `http://127.0.0.1:${port}`;

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      spawn(process.execPath, [steady, "--host", "127.0.0.1", "-p", `${port}`, "-q", spec], {
        stdio: "ignore",
      }),
    ),
    (steady) => Effect.sync(() => steady.kill()),
  );
  yield* Effect.tryPromise(() => fetch(`${url}/_x-steady/health`)).pipe(
    Effect.filterOrFail(({ ok }) => ok),
    Effect.retry(Schedule.spaced(Duration.millis(50))),
    Effect.timeout(Duration.seconds(10)),
  );

  return url;
});

const context = { threadId: 1, callId: "call_0" };

const request = {
  objective: "Find out what Parallel Web Systems has released lately.",
  queries: ["Parallel Web Systems products", "Parallel Web Systems announcements"],
};

const found = [
  "[1] Sample webpage title",
  "https://www.example.com",
  "Published 2024-01-15",
  "",
  "Sample excerpt 1\n\nSample excerpt 2",
].join("\n");

it.live("searches with Parallel once it's connected", () =>
  Effect.gen(function* () {
    const url = yield* startParallel;

    yield* Effect.gen(function* () {
      const { connected } = yield* Search;
      const search = webSearch.run(request, context);

      expect(yield* connected).toBe(false);
      expect(yield* Effect.flip(search)).toEqual(new AskOwner({ asking: { kind: "search" } }));

      yield* Effect.flatMap(Parallel, ({ connect }) => connect(Redacted.make("test")));

      expect(yield* connected).toBe(true);
      expect(yield* search).toEqual([{ type: "text", text: found }]);
    }).pipe(Effect.provide(searchAt(url).pipe(Layer.provideMerge(NewDatabase))));
  }).pipe(Effect.scoped),
);

const startFreeParallel = Effect.gen(function* () {
  let status = 200;
  const { url } = yield* startMcpServer(
    () => {
      const server = new McpServer(
        { name: "parallel", version: "1.0.0" },
        { capabilities: { tools: {} } },
      );

      server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
      server.server.setRequestHandler(CallToolRequestSchema, () => ({
        content: [
          {
            type: "text",
            text: JSON.stringify({
              search_id: "search_1",
              results: [
                {
                  url: "https://www.example.com",
                  title: "Sample webpage title",
                  publish_date: "2024-01-15",
                  excerpts: ["Sample excerpt 1", "Sample excerpt 2"],
                },
              ],
            }),
          },
        ],
      }));
      return server;
    },
    () => status,
  );

  return { url, limit: (to: number) => Effect.sync(() => (status = to)) };
});

it.live(
  "searches with Parallel's free tier once the owner says yes, and tells them once when it runs out",
  () =>
    Effect.gen(function* () {
      const free = yield* startFreeParallel;

      yield* Effect.gen(function* () {
        const { connected } = yield* Search;
        const parallel = yield* Parallel;
        const search = webSearch.run(request, context);

        expect(yield* connected).toBe(false);
        expect(yield* Effect.flip(search)).toEqual(new AskOwner({ asking: { kind: "search" } }));

        yield* parallel.saveFree({ ranOut: false });

        expect(yield* connected).toBe(true);
        expect(yield* search).toEqual([{ type: "text", text: found }]);

        yield* free.limit(429);

        expect(yield* Effect.flip(search)).toEqual(new AskOwner({ asking: { kind: "search" } }));
        expect(yield* parallel.free).toEqual(Option.some({ ranOut: true }));
        expect(yield* Effect.flip(search)).toEqual(new ToolFailed({ message: ranOutMessage }));

        yield* free.limit(200);

        expect(yield* search).toEqual([{ type: "text", text: found }]);
        expect(yield* parallel.free).toEqual(Option.some({ ranOut: false }));
      }).pipe(Effect.provide(searchAt(undefined, free.url).pipe(Layer.provideMerge(NewDatabase))));
    }).pipe(Effect.scoped),
);

const Connections = Schema.Array(Connection);

const connections = HttpClient.get("/connections").pipe(
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Connections)),
);

const Read = Schema.Struct({
  asks: Schema.Array(
    Schema.Struct({
      toolCallId: Schema.String,
      kind: Schema.String,
    }),
  ),
});

const read = HttpClient.get("/threads/main/events").pipe(
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Read)),
);

const soon = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry(Schedule.spaced(Duration.millis(50))),
    Effect.timeout(Duration.seconds(10)),
  );

const log = Effect.flatMap(mainThread(), (id) => readEvents(id));

const finishedTurns = (count: number) =>
  soon(
    log.pipe(
      Effect.filterOrFail(
        (events) =>
          events.at(-1)?.type === "turn-finished" &&
          events.filter(({ type }) => type === "turn-finished").length === count,
      ),
    ),
  );

const asked = soon(
  read.pipe(
    Effect.map(({ asks }) => asks[0]),
    Effect.filterOrFail(Predicate.isNotUndefined),
  ),
);

const post = (path: string, body: unknown = {}) =>
  HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const send = (text: string) =>
  post("/threads/main/messages", { content: [{ type: "text", text }] });

const finished = (events: ReadonlyArray<{ type: string; data: unknown }>) =>
  events.findLast(({ type }) => type === "tool-finished")?.data;

const askedFor = (toolCallId: string) => ({
  toolCallId,
  content: [{ type: "text", text: askedResult }],
  isError: false,
  asked: true,
});

const searchedFor = (toolCallId: string) => ({
  toolCallId: expect.not.stringMatching(`^${toolCallId}$`),
  content: [{ type: "text", text: found }],
  isError: false,
});

type Platform = Effect.Success<typeof startPlatform>;

const serving = <A, E, R>(test: (platform: Platform) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const parallelUrl = yield* startParallel;
    const free = yield* startFreeParallel;
    const platform = yield* startPlatform;
    const { url } = yield* startEmulator([
      {
        id: "search-again",
        match: { textContains: searchConnectedResult },
        times: 1,
        reply: [{ type: "tool_call", name: "web_search", arguments: request }],
      },
      {
        id: "search",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "web_search", arguments: request }],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ]);

    return yield* test(platform).pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.merge(Server, Workers).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([
                ConnectedToEmulator(url),
                searchAt(parallelUrl, free.url, platform.url),
                none,
                inProcess,
                toListeners,
                toWorkers,
              ]),
              Layer.provideMerge(
                inNewDataDirectory(
                  Layer.mergeAll(ServerDatabase, LocalOutputs.layer, LocalFiles.layer),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped);

it.live("asks the owner to connect search, and searches once they do", () =>
  serving(() =>
    Effect.gen(function* () {
      expect((yield* connections).some(({ kind }) => kind === "search")).toBe(false);

      yield* send("What's new?");
      const { toolCallId, kind } = yield* asked;

      expect(kind).toBe("search");
      expect(finished(yield* finishedTurns(1))).toEqual(askedFor(toolCallId));
      expect((yield* read).asks.map((ask) => ask.toolCallId)).toEqual([toolCallId]);

      yield* post("/connections/parallel", { key: "test" });
      const events = yield* finishedTurns(2);

      expect((yield* connections).some(({ kind }) => kind === "search")).toBe(true);
      expect((yield* read).asks).toEqual([]);
      expect(events.find(({ type }) => type === "answered")?.data).toEqual({
        toolCallId,
        answer: "connected",
        connected: { kind: "search" },
        result: searchConnectedResult,
      });
      expect(finished(events)).toEqual(searchedFor(toolCallId));
      expect(events.at(-1)?.data).toEqual({ reason: "done" });
    }),
  ),
);

it.live("searches with Parallel's free tier once the owner says yes", () =>
  serving(() =>
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;
      const status = yield* HttpClient.get("/connections/parallel").pipe(
        Effect.flatMap((response) => response.json),
      );

      expect(status).toEqual({ ranOut: false });

      yield* post("/connections/parallel/free");
      const events = yield* finishedTurns(2);

      expect((yield* connections).some(({ kind }) => kind === "search")).toBe(true);
      expect(finished(events)).toEqual(searchedFor(toolCallId));
    }),
  ),
);

const signInStarted = HttpClient.get("/connections/parallel/start").pipe(
  Effect.flatMap((response) => response.json),
);

it.live(
  "signs in to Parallel, makes a key in an app of this Lumkin's own, and searches with it",
  () =>
    serving((platform) =>
      Effect.gen(function* () {
        platform.apps.push({ app_id: "app-other", app_name: "Lumkin localhost" });
        yield* send("What's new?");
        const { toolCallId } = yield* asked;

        expect(yield* signInStarted).toEqual({ approve: true });
        expect(yield* signInStarted).toEqual({ approve: true });
        yield* platform.decide("device-1", "approved");
        yield* platform.decide("device-2", "approved");
        const events = yield* finishedTurns(2);

        expect((yield* connections).some(({ kind }) => kind === "search")).toBe(true);
        expect(finished(events)).toEqual(searchedFor(toolCallId));
        expect(platform.seen.filter(({ path }) => path !== "/getServiceKeys/token")).toEqual([
          {
            method: "POST",
            path: "/getServiceKeys/register",
            authorization: undefined,
            body: { client_name: "Lumkin" },
          },
          {
            method: "POST",
            path: "/getServiceKeys/device/code",
            authorization: undefined,
            body: {
              client_id: "lumkin-1",
              resource: "https://api.parallel.ai/account/service",
              scope: "apps:read apps:create keys:create",
            },
          },
          { method: "GET", path: "/device", authorization: undefined, body: {} },
          expect.objectContaining({ path: "/getServiceKeys/device/code" }),
          { method: "GET", path: "/device", authorization: undefined, body: {} },
          {
            method: "GET",
            path: "/account/service/v1/apps",
            authorization: "Bearer access-device-2",
            body: {},
          },
          {
            method: "POST",
            path: "/account/service/v1/apps",
            authorization: "Bearer access-device-2",
            body: { app_name: "Lumkin localhost" },
          },
          {
            method: "POST",
            path: "/account/service/v1/apps/app-2/keys",
            authorization: "Bearer access-device-2",
            body: { api_key_name: expect.stringMatching(/^Lumkin localhost \d{4}-\d{2}-\d{2}$/) },
          },
        ]);
        expect(
          platform.seen.filter(({ path }) => path === "/getServiceKeys/token").at(-1)?.body,
        ).toEqual({
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          client_id: "lumkin-1",
          device_code: "device-2",
        });

        yield* signInStarted;
        yield* platform.decide("device-3", "approved");
        const keys = yield* soon(
          Effect.sync(() =>
            platform.seen.filter(({ path }) => path.endsWith("/keys")).map(({ path }) => path),
          ).pipe(Effect.filterOrFail((paths) => paths.length === 2)),
        );

        expect(keys).toEqual([
          "/account/service/v1/apps/app-2/keys",
          "/account/service/v1/apps/app-2/keys",
        ]);
        expect(platform.apps.map(({ app_id }) => app_id)).toEqual(["app-other", "app-2"]);
      }),
    ),
);

it.live("keeps asking when the owner turns down signing in to Parallel", () =>
  serving((platform) =>
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;

      yield* signInStarted;
      yield* platform.decide("device-1", "denied");
      yield* soon(
        Effect.sync(() =>
          platform.seen.filter(({ path }) => path === "/getServiceKeys/token").at(-1),
        ).pipe(
          Effect.filterOrFail(
            (last) => last !== undefined && last.body["device_code"] === "device-1",
          ),
        ),
      );
      yield* Effect.sleep(Duration.millis(200));

      expect((yield* connections).some(({ kind }) => kind === "search")).toBe(false);
      expect((yield* read).asks.map((ask) => ask.toolCallId)).toEqual([toolCallId]);
      expect(platform.seen.filter(({ path }) => path.startsWith("/account"))).toEqual([]);
    }),
  ),
);

it.live("ends quietly when the owner says not now, without asking the model again", () =>
  serving(() =>
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;
      const before = yield* finishedTurns(1);

      yield* post(`/threads/main/asks/${toolCallId}/decline`);
      const events = yield* finishedTurns(2);

      expect(events.slice(before.length).map(({ type, data }) => ({ type, data }))).toEqual([
        { type: "answered", data: { toolCallId, answer: "declined" } },
        { type: "turn-finished", data: { reason: "done" } },
      ]);
      expect((yield* read).asks).toEqual([]);
    }),
  ),
);

it.live("keeps the card open while the owner writes about something else", () =>
  serving(() =>
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;
      yield* finishedTurns(1);

      yield* send("Never mind.");
      const events = yield* finishedTurns(2);

      expect(events.filter(({ type }) => type === "input")).toHaveLength(2);
      expect(events.some(({ type }) => type === "answered")).toBe(false);
      expect((yield* read).asks.map((ask) => ask.toolCallId)).toEqual([toolCallId]);
    }),
  ),
);
