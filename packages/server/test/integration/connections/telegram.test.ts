import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Predicate, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { connectedAccount, connectedResult, declinedResult } from "@lumkin/api";
import { Telegram } from "#connections/telegram.ts";
import { none } from "#environment/environments.ts";
import * as LocalFiles from "#files/local.ts";
import { Server } from "#server.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "../browser-headers.ts";
import { ConnectedToEmulator, startEmulator } from "../emulator.ts";
import { inNewDataDirectory, ServerDatabase } from "../new-database.ts";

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

const finishedTurn = soon(
  read.pipe(
    Effect.map(({ events }) => events),
    Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished"),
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

const serving = <A, E, R>(test: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator([
      {
        id: "connect",
        match: { hasToolResult: false },
        reply: [{ type: "tool_call", name: "connect", arguments: { service: "telegram" } }],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
    ]);

    return yield* test.pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            Layer.merge(Server, Workers).pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ConnectedToEmulator(url), none, inProcess, toListeners, toWorkers]),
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

it.live("asks the owner to connect Telegram, and goes on without it when they say not now", () =>
  serving(
    Effect.gen(function* () {
      yield* post("/threads/main/messages", {
        content: [{ type: "text", text: "Can I message you on Telegram?" }],
      });
      const { toolCallId, capability } = yield* asked;

      expect(capability).toBe("telegram");

      yield* post(`/threads/main/asks/${toolCallId}/decline`);
      const events = yield* finishedTurn;

      expect(events.find(({ type }) => type === "tool-finished")?.data).toEqual({
        toolCallId,
        content: [{ type: "text", text: declinedResult("telegram") }],
        isError: true,
      });
      expect((yield* read).asks).toEqual([]);
    }),
  ),
);

it.live("turns down what isn't a bot's token, without asking Telegram or keeping it", () =>
  serving(
    Effect.gen(function* () {
      for (const token of ["not a token", "123:abc/../getUpdates", "abc:def"]) {
        expect((yield* post("/connections/telegram", { token })).status).toBe(400);
      }
      expect(yield* Effect.flatMap(Telegram, ({ token }) => token)).toEqual(Option.none());
    }),
  ),
);

it("tells the model the bot's address, and the page which bot", () => {
  const result = connectedResult("telegram", "lumkin_home_bot");

  expect(result).toBe(
    "The owner connected their Telegram bot, @lumkin_home_bot, at https://t.me/lumkin_home_bot. Messages to it don't reach you yet.",
  );
  expect(connectedAccount(result)).toBe("@lumkin_home_bot");
});
