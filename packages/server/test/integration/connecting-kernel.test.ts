import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { Ask, Connection } from "@lumkin/api";
import { Kernel } from "#connections/kernel.ts";
import * as LocalFiles from "#files/local.ts";
import { connectedResult } from "#kernel/connector.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "./browser-headers.ts";
import { ConnectedToEmulator, startEmulator } from "./emulator.ts";
import { goodKey, projectKey, startKernel } from "./kernel-api.ts";
import { inNewDataDirectory, NewWorkspace, ServerDatabase } from "./new-database.ts";
import { ServerForOne } from "./one-person.ts";
import { soon } from "./waiting.ts";

const get = <S extends Schema.Top>(path: string, schema: S) =>
  HttpClient.get(path).pipe(
    Effect.flatMap((response) => response.json),
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
  );

const post = (path: string, body: unknown = {}) =>
  HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const asks = Effect.map(
  get("/threads/main/events", Schema.Struct({ asks: Schema.Array(Ask) })),
  (thread) => thread.asks,
);

const askedOf = (kind: string) =>
  soon(Effect.flatMap(asks, (open) => Effect.fromNullishOr(open.find((ask) => ask.kind === kind))));

const say = (text: string) => post("/threads/main/messages", { content: [{ type: "text", text }] });

const isConnected = Effect.map(get("/connections", Schema.Array(Connection)), (all) =>
  all.some(({ kind }) => kind === "browser"),
);

const serving = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const kernel = yield* startKernel;
    const { url } = yield* startEmulator([
      {
        id: "connected",
        match: { textContains: connectedResult },
        times: 1,
        reply: [{ type: "text", text: "Connected." }],
      },
      {
        id: "connect",
        match: { textContains: "Set up Kernel.", hasToolResult: false },
        times: 1,
        reply: [
          {
            type: "tool_call",
            name: "settings__connect",
            arguments: { service: "browser", message: "Connect Kernel?" },
          },
        ],
      },
      {
        id: "disconnect",
        match: { textContains: "Forget Kernel." },
        times: 1,
        reply: [
          { type: "tool_call", name: "settings__disconnect", arguments: { service: "browser" } },
        ],
      },
      { id: "answer", reply: [{ type: "text", text: "Done." }] },
    ]);

    return yield* test.pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.merge(ServerForOne, Workers).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([
                ConnectedToEmulator(url),
                NewWorkspace,
                inProcess,
                toListeners,
                toWorkers,
              ]),
              Layer.provideMerge(Kernel.layerAt(kernel.url)),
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

it.live("connects Kernel with a key that works, and forgets it when the owner disconnects it", () =>
  serving(
    Effect.gen(function* () {
      const { key } = yield* Kernel;

      yield* say("Set up Kernel.");
      yield* askedOf("browser");

      expect((yield* post("/connections/kernel", { key: "sk_wrong" })).status).toBe(400);
      expect((yield* post("/connections/kernel", { key: projectKey })).status).toBe(422);
      expect(yield* key).toEqual(Option.none());
      expect(yield* isConnected).toBe(false);

      expect((yield* post("/connections/kernel", { key: goodKey })).status).toBe(204);
      expect(Option.map(yield* key, Redacted.value)).toEqual(Option.some(goodKey));
      expect(yield* isConnected).toBe(true);
      expect(yield* asks).toEqual([]);

      yield* say("Forget Kernel.");
      const { toolCallId, ...asked } = yield* askedOf("disconnect");

      expect(asked).toMatchObject({ from: { kind: "browser" } });
      expect(Option.isSome(yield* key)).toBe(true);

      yield* post(`/threads/main/asks/${toolCallId}/disconnect`);
      expect(yield* key).toEqual(Option.none());
      expect(yield* isConnected).toBe(false);
    }),
  ),
);
