import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Predicate, Redacted, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { declinedResult } from "@lumkin/api";
import { stoppedResult } from "@lumkin/api/events.ts";
import { Parallel } from "#connections/parallel.ts";
import { none } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { Search } from "#search/search.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { NotConnected } from "#tools/tool.ts";
import { webSearch } from "#tools/web-search.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { ConnectedToEmulator, startEmulator } from "./emulator.ts";
import { inNewDataDirectory, NewDatabase, searchAt, ServerDatabase } from "./new-database.ts";

// Copied from Parallel's TypeScript SDK, which embeds it in scripts/mock to test against.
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

/**
 * Steady, answering as Parallel's API does by its published spec, with the spec's examples. It
 * turns down any request the spec doesn't allow.
 */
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
      expect(yield* Effect.flip(search)).toEqual(new NotConnected({ capability: "search" }));

      yield* Effect.flatMap(Parallel, ({ connect }) => connect(Redacted.make("test")));

      expect(yield* connected).toBe(true);
      expect(yield* search).toEqual([{ type: "text", text: found }]);
    }).pipe(Effect.provide(searchAt(url).pipe(Layer.provideMerge(NewDatabase))));
  }).pipe(Effect.scoped),
);

const Connections = Schema.Struct({
  model: Schema.Struct({ connected: Schema.Boolean }),
  search: Schema.Struct({ connected: Schema.Boolean }),
});

const connections = HttpClient.get("/connections").pipe(
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Connections)),
);

const Read = Schema.Struct({
  events: Schema.Array(Schema.Struct({ type: Schema.String, data: Schema.Unknown })),
  asks: Schema.Array(Schema.Struct({ toolCallId: Schema.String, capability: Schema.String })),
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

/** The main thread's events, once its turn has finished. */
const finishedTurn = soon(
  read.pipe(
    Effect.map(({ events }) => events),
    Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
  ),
);

/** The call the main thread's turn is waiting on the owner for. */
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
  events.find(({ type }) => type === "tool-finished")?.data;

/** A server and its workers, with the model searching once and then answering. */
const serving = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const parallelUrl = yield* startParallel;
    const { url } = yield* startEmulator([
      {
        id: "search",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "web_search", arguments: request }],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ]);

    return yield* test.pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.merge(Server, Workers).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([
                ConnectedToEmulator(url),
                searchAt(parallelUrl),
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
  serving(
    Effect.gen(function* () {
      expect((yield* connections).search.connected).toBe(false);

      yield* send("What's new?");
      const { toolCallId, capability } = yield* asked;

      expect(capability).toBe("search");
      expect((yield* read).events.at(-1)?.type).toBe("tool-started");

      yield* post("/connections/parallel", { key: "test" });
      const events = yield* finishedTurn;

      expect((yield* connections).search.connected).toBe(true);
      expect((yield* read).asks).toEqual([]);
      expect(finished(events)).toEqual({
        toolCallId,
        content: [{ type: "text", text: found }],
        isError: false,
      });
      expect(events.at(-1)?.data).toEqual({ reason: "done" });
    }),
  ),
);

const declined = [{ type: "text", text: declinedResult("search") }];

it.live("goes on without searching when the owner says not now", () =>
  serving(
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;

      yield* post(`/threads/main/asks/${toolCallId}/decline`);
      const events = yield* finishedTurn;

      expect(finished(events)).toEqual({ toolCallId, content: declined, isError: true });
      expect(events.at(-1)?.data).toEqual({ reason: "done" });
      expect((yield* read).asks).toEqual([]);
    }),
  ),
);

it.live("takes a new message as not now", () =>
  serving(
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;

      yield* send("Never mind.");
      const events = yield* finishedTurn;

      expect(finished(events)).toEqual({ toolCallId, content: declined, isError: true });
      expect(events.filter(({ type }) => type === "input")).toHaveLength(2);
    }),
  ),
);

it.live("ends the turn when stopped while asking", () =>
  serving(
    Effect.gen(function* () {
      yield* send("What's new?");
      const { toolCallId } = yield* asked;

      yield* post("/threads/main/stop");
      const events = yield* finishedTurn;

      expect(finished(events)).toEqual({
        toolCallId,
        content: [{ type: "text", text: stoppedResult }],
        isError: true,
      });
      expect(events.at(-1)?.data).toEqual({ reason: "stopped" });
    }),
  ),
);
