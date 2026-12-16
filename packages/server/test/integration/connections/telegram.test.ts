import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Predicate, Redacted, Schedule, Schema } from "effect";
import { TestClock } from "effect/testing";
import { HttpClient, HttpClientRequest } from "effect/http";

import { connectedAccount, connectedResult, declinedResult } from "@lumkin/api";
import { Telegram, type Update } from "#connections/telegram.ts";
import { answer, expiredWords, pairedWords } from "#telegram/polling.ts";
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
  asks: Schema.Array(
    Schema.Struct({
      toolCallId: Schema.String,
      capability: Schema.String,
      bot: Schema.optionalKey(Schema.String),
      paired: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

const Pairing = Schema.Struct({
  username: Schema.String,
  link: Schema.String,
  expiresAt: Schema.Int,
});

const pairing = HttpClientRequest.post("/connections/telegram/pairing").pipe(
  HttpClient.execute,
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Pairing)),
);

const bot = { token: Redacted.make("123:fake"), username: "lumkin_home_bot" };

const start = (text: string, chat: "private" | "group" = "private"): Update => ({
  update_id: 1,
  message: { chat: { id: 42, type: chat }, from: { id: 7, first_name: "Thomas" }, text },
});

const added = (by: number, from = "left", to = "member", chat = "group"): Update => ({
  update_id: 2,
  my_chat_member: {
    chat: { id: -100, type: chat },
    from: { id: by },
    old_chat_member: { status: from },
    new_chat_member: { status: to },
  },
});

const codeOf = (link: string) => new URL(link).searchParams.get("start") ?? "";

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
              Layer.provide([ConnectedToEmulator(url), none, toWorkers]),
              Layer.provideMerge([inProcess, toListeners]),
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
      expect(yield* Effect.flatMap(Telegram, ({ bot }) => bot)).toEqual(Option.none());
    }),
  ),
);

it("tells the model the bot's address, and the page which bot", () => {
  const result = connectedResult("telegram", "lumkin_home_bot");

  expect(result).toBe(
    "The owner connected their Telegram bot, @lumkin_home_bot, at https://t.me/lumkin_home_bot, and paired their Telegram account with it. Messages to it don't reach you yet.",
  );
  expect(connectedAccount(result)).toBe("@lumkin_home_bot");
});

it.live("pairs the owner once they tap Start with the link, and answers the ask", () =>
  serving(
    Effect.gen(function* () {
      const telegram = yield* Telegram;

      yield* post("/threads/main/messages", {
        content: [{ type: "text", text: "Can I message you on Telegram?" }],
      });
      const { toolCallId } = yield* asked;

      expect((yield* post("/connections/telegram/pairing")).status).toBe(404);
      yield* telegram.connect(bot);
      expect((yield* asked).bot).toBe("lumkin_home_bot");

      const { username, link } = yield* pairing;
      expect(username).toBe("lumkin_home_bot");
      expect(link).toMatch(/^https:\/\/t\.me\/lumkin_home_bot\?start=[\w-]{43}$/);

      expect(yield* answer(username, start(`/start ${codeOf(link)}`, "group"))).toEqual(
        Option.none(),
      );
      expect(yield* answer(username, start("/start someone-elses-code"))).toEqual(Option.none());
      expect(yield* answer(username, start(`/start ${codeOf(link)}`))).toEqual(
        Option.some({ kind: "reply", chatId: 42, text: pairedWords }),
      );
      expect(yield* answer(username, start(`/start ${codeOf(link)}`))).toEqual(Option.none());
      expect(Option.map(yield* telegram.bot, ({ started }) => started)).toEqual(Option.some(true));

      const events = yield* finishedTurn;
      expect(events.find(({ type }) => type === "tool-finished")?.data).toEqual({
        toolCallId,
        content: [{ type: "text", text: connectedResult("telegram", "lumkin_home_bot") }],
        isError: false,
      });
    }),
  ),
);

it.live("says a link has expired, and makes each new link replace the last", () =>
  serving(
    Effect.gen(function* () {
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      const first = yield* pairing;
      const second = yield* pairing;

      expect(yield* answer(bot.username, start(`/start ${codeOf(first.link)}`))).toEqual(
        Option.none(),
      );
      const late = Effect.andThen(
        TestClock.setTime(second.expiresAt),
        answer(bot.username, start(`/start ${codeOf(second.link)}`)),
      ).pipe(Effect.provide(TestClock.layer()));

      expect(yield* late).toEqual(Option.some({ kind: "reply", chatId: 42, text: expiredWords }));
    }),
  ),
);

it.live("leaves a group anyone but the owner adds it to, and stays in the owner's", () =>
  serving(
    Effect.gen(function* () {
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      const { link } = yield* pairing;
      const leave = Option.some({ kind: "leave", chatId: -100 });

      expect(yield* answer(bot.username, added(7))).toEqual(leave);

      yield* answer(bot.username, start(`/start ${codeOf(link)}`));

      expect(yield* answer(bot.username, added(7))).toEqual(Option.none());
      expect(
        yield* answer(bot.username, added(7, "kicked", "administrator", "supergroup")),
      ).toEqual(Option.none());
      expect(yield* answer(bot.username, added(8))).toEqual(leave);
      expect(yield* answer(bot.username, added(8, "kicked", "administrator", "channel"))).toEqual(
        leave,
      );
      expect(yield* answer(bot.username, added(8, "member", "administrator"))).toEqual(
        Option.none(),
      );
      expect(yield* answer(bot.username, added(8, "member", "left"))).toEqual(Option.none());
      expect(yield* answer(bot.username, added(8, "left", "member", "private"))).toEqual(
        Option.none(),
      );
    }),
  ),
);

it.live(
  "keeps the owner paired when the same bot reconnects, and asks them to start a new one",
  () =>
    serving(
      Effect.gen(function* () {
        const telegram = yield* Telegram;
        const started = Effect.map(
          telegram.bot,
          Option.map(({ started }) => started),
        );
        const family = { token: Redacted.make("456:fake"), username: "lumkin_family_bot" };

        expect(yield* telegram.connect(bot)).toBe(false);
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        expect(yield* telegram.connect(bot)).toBe(true);

        yield* post("/threads/main/messages", {
          content: [{ type: "text", text: "Use my family bot instead" }],
        });
        expect(yield* asked).toMatchObject({ bot: "lumkin_home_bot", paired: true });

        expect(yield* telegram.connect(family)).toBe(false);
        expect(yield* asked).toMatchObject({ bot: "lumkin_family_bot", paired: false });
        expect(yield* answer(family.username, added(7))).toEqual(Option.none());

        const { username, link } = yield* pairing;
        expect(username).toBe("lumkin_family_bot");
        expect(yield* answer(username, start(`/start ${codeOf(link)}`))).toEqual(
          Option.some({ kind: "reply", chatId: 42, text: pairedWords }),
        );
        expect(yield* started).toEqual(Option.some(true));
        yield* finishedTurn;
      }),
    ),
);
