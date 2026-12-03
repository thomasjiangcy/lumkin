import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Redacted, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { Parallel } from "#connections/parallel.ts";
import { none } from "#environment/environments.ts";
import { Files } from "#files/local.ts";
import { Search } from "#search/search.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { Outputs } from "#tools/outputs/local.ts";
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
      expect((yield* Effect.flip(search)).message).toBe("No search provider is connected yet.");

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

const Events = Schema.Struct({
  events: Schema.Array(Schema.Struct({ type: Schema.String, data: Schema.Unknown })),
});

/** The main thread's events, once its turn has finished. */
const finishedTurn = HttpClient.get("/threads/main/events").pipe(
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Events)),
  Effect.map(({ events }) => events),
  Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
  Effect.retry(Schedule.spaced(Duration.millis(50))),
  Effect.timeout(Duration.seconds(10)),
);

it.live("searches the web for the model, once the owner connects Parallel", () =>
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

    yield* Effect.gen(function* () {
      expect((yield* connections).search.connected).toBe(false);

      yield* HttpClientRequest.post("/connections/parallel").pipe(
        HttpClientRequest.bodyJsonUnsafe({ key: "test" }),
        HttpClient.execute,
      );
      expect((yield* connections).search.connected).toBe(true);

      yield* HttpClientRequest.post("/threads/main/messages").pipe(
        HttpClientRequest.bodyJsonUnsafe({ content: [{ type: "text", text: "What's new?" }] }),
        HttpClient.execute,
      );
      const events = yield* finishedTurn;

      expect(events.find(({ type }) => type === "tool-finished")?.data).toEqual({
        toolCallId: expect.any(String),
        content: [{ type: "text", text: found }],
        isError: false,
      });
    }).pipe(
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
                inNewDataDirectory(Layer.mergeAll(ServerDatabase, Outputs, Files)),
              ),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);
