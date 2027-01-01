import { createHash, randomUUID } from "node:crypto";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { expect, it } from "@effect/vitest";
import {
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { HttpClient, HttpClientRequest } from "effect/http";
import { SqlClient } from "effect/sql";

import { Connection } from "@lumkin/api";
import { en } from "@lumkin/words/en.ts";
import { zhHans } from "@lumkin/words/zh-hans.ts";
import { Parallel } from "#connections/parallel.ts";
import { buildPrompt } from "#thread/prompt.ts";
import { readEvents } from "#thread/events.ts";
import { mainThread, sendMessage, startThread } from "#thread/threads.ts";
import { updateSetting } from "#settings.ts";
import { Telegram, type Update } from "#telegram/telegram.ts";
import type { Channel } from "#external/channel.ts";
import { arrivedIn } from "#telegram/arrived.ts";
import { channelThrough } from "#telegram/channel.ts";
import { Delivery, isTyping } from "#external/delivery.ts";
import { nextOnTelegram } from "../../next-on-telegram.ts";
import { forgetProvider } from "#model/providers.ts";
import { fetchFiles } from "#tools/fetch-files.ts";
import { handle, Listening } from "#external/listening.ts";
import { MemberChannels } from "#member/channels.ts";
import { runDue } from "#automations/runs.ts";
import {
  answeredCards,
  findThread,
  questionFor,
  recordEdited,
  recordedAs,
  recordReceived,
  recordSent,
  sentFor,
  threadFor,
  linkedState,
  setBlocked,
} from "#external/threads.ts";
import { updateGroupSetting } from "#external/group-settings.ts";
import { cardFor, closedCard, groupFailedNotice, payloadFor } from "#external/cards.ts";
import { drawn } from "#telegram/drawn.ts";
import { connectedResult, disconnectedResult } from "#telegram/connector.ts";
import { closedResult } from "#thread/answers.ts";
import { openCards } from "#thread/asks.ts";
import { Environment } from "#environment/environment.ts";
import { Environments } from "#environment/environments.ts";
import { Places } from "#files/places.ts";
import { FileStore } from "#files/store.ts";
import * as LocalFiles from "#files/local.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { toListeners } from "#updates.ts";
import { Workers } from "#workers.ts";
import { SignedInAsOwner } from "../browser-headers.ts";
import { calls, ConnectedToEmulator, startEmulator } from "../emulator.ts";
import { inNewDataDirectory, NewWorkspace, owner, serverDatabase } from "../new-database.ts";
import {
  givingUpOnStalls,
  type Hosted,
  startTelegramApi,
  startTelegramBot,
} from "./telegram-api.ts";
import { answer } from "./telegram-arrivals.ts";
import { ServerForOne } from "../one-person.ts";
import { soon, until } from "../waiting.ts";

const Read = Schema.Struct({
  asks: Schema.Array(
    Schema.Struct({
      toolCallId: Schema.String,
      kind: Schema.String,
    }),
  ),
});

const status = HttpClient.get("/connections/telegram").pipe(
  Effect.flatMap((response) => response.json),
);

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

const update = (fields: Omit<Update, "raw">): Update => ({ ...fields, raw: fields });

const message = (
  id: number,
  fields: Record<string, unknown>,
  {
    from = 7,
    chat = 7,
    type = "private",
    title,
  }: { from?: number; chat?: number; type?: string; title?: string } = {},
): Update => ({
  update_id: 1000 + id,
  message: {
    message_id: id,
    chat: { id: chat, type, ...(title === undefined ? {} : { title }) },
    from: { id: from, first_name: "Thomas" },
    ...(typeof fields.text === "string" ? { text: fields.text } : {}),
    ...(typeof fields.migrate_from_chat_id === "number"
      ? { migrate_from_chat_id: fields.migrate_from_chat_id }
      : {}),
  },
  raw: {
    update_id: 1000 + id,
    message: {
      message_id: id,
      date: 1797500000,
      chat: { id: chat, type, ...(title === undefined ? {} : { title }) },
      from: { id: from, is_bot: false, first_name: "Thomas" },
      ...fields,
    },
  },
});

const start = (text: string, chat: "private" | "group" = "private") =>
  message(1, { text }, { type: chat });

const added = (by: number, from = "left", to = "member", chat = "group") =>
  update({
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

const finishedTurn = soon(
  log.pipe(Effect.filterOrFail((events) => events.at(-1)?.type === "turn-finished")),
);

const firstOpenAsk = (threadId: string) =>
  Effect.map(openCards(threadId), (cards) => Option.fromUndefinedOr(cards[0]));

const asked = soon(
  read.pipe(
    Effect.map(({ asks }) => asks[0]),
    Effect.filterOrFail(Predicate.isNotUndefined),
  ),
);

const post = (path: string, body: unknown = {}) =>
  HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body), HttpClient.execute);

const connecting = [
  {
    id: "connect",
    match: { hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "settings__connect",
        arguments: { service: "telegram", message: "Connect telegram?" },
      },
    ],
  },
  { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
];

const Served = Layer.merge(ServerForOne, Workers);
const ServedWithTelegram = Layer.merge(Listening, Delivery).pipe(
  Layer.provide(MemberChannels),
  Layer.provideMerge(Served),
);

const serving = <A, E, R>(
  test: Effect.Effect<A, E, R> | ((url: string) => Effect.Effect<A, E, R>),
  rules: ReadonlyArray<unknown> = connecting,
  telegramUrl?: string,
  running: typeof Served = Served,
) =>
  Effect.gen(function* () {
    const { url } = yield* startEmulator(rules);

    return yield* (typeof test === "function" ? test(url) : test).pipe(
      Effect.provide(
        SignedInAsOwner.pipe(
          Layer.provideMerge(
            running.pipe(
              Layer.provideMerge(NodeHttpServer.layerTest),
              Layer.provide([ConnectedToEmulator(url), toWorkers]),
              Layer.provideMerge([inProcess, toListeners, NewWorkspace]),
              Layer.provideMerge(
                inNewDataDirectory(
                  Layer.mergeAll(serverDatabase(telegramUrl), LocalOutputs.layer, LocalFiles.layer),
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
      const { toolCallId, kind } = yield* asked;

      expect(kind).toBe("telegram");

      yield* finishedTurns(1);
      yield* post(`/threads/main/asks/${toolCallId}/decline`);
      const events = yield* finishedTurns(2);

      expect(events.slice(-2).map(({ type, data }) => ({ type, data }))).toEqual([
        { type: "answered", data: { toolCallId, answer: "declined" } },
        { type: "turn-finished", data: { reason: "done" } },
      ]);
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

it("tells the model the bot's address", () => {
  expect(connectedResult("lumkin_home_bot")).toBe(
    "The owner paired their Telegram account with the bot @lumkin_home_bot, at https://t.me/lumkin_home_bot. Their messages to it reach you in a thread of its own, and your replies there go back to them on Telegram.",
  );
  expect(connectedResult("lumkin_home_bot", true)).toContain(
    "they can send /setprivacy to @BotFather, pick @lumkin_home_bot, then Disable.",
  );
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
      expect(yield* status).toEqual({
        bot: null,
        paired: false,
        largeFiles: false,
        groupPrivacy: false,
      });
      yield* telegram.connect(bot);
      expect(yield* status).toEqual({
        bot: "lumkin_home_bot",
        paired: false,
        largeFiles: false,
        groupPrivacy: false,
      });

      const { username, link } = yield* pairing;
      expect(username).toBe("lumkin_home_bot");
      expect(link).toMatch(/^https:\/\/t\.me\/lumkin_home_bot\?start=[\w-]{43}$/);

      expect(yield* answer(username, start(`/start ${codeOf(link)}`, "group"))).toEqual(
        Option.none(),
      );
      expect(yield* answer(username, start("/start someone-elses-code"))).toEqual(Option.none());
      expect(yield* answer(username, start(`/start ${codeOf(link)}`))).toEqual(
        Option.some({ kind: "reply", externalId: "7", text: en.channelPaired }),
      );
      expect(yield* answer(username, start(`/start ${codeOf(link)}`))).toEqual(Option.none());
      expect(yield* status).toEqual({
        bot: "lumkin_home_bot",
        paired: true,
        largeFiles: false,
        groupPrivacy: false,
      });

      const events = yield* finishedTurns(2);
      expect(events.find(({ type }) => type === "answered")?.data).toEqual({
        toolCallId,
        answer: "connected",
        connected: { kind: "telegram", account: "lumkin_home_bot" },
        result: connectedResult("lumkin_home_bot"),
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

      expect(yield* late).toEqual(
        Option.some({ kind: "reply", externalId: "7", text: en.channelLinkExpired }),
      );
    }),
  ),
);

it.live("leaves a group anyone but the owner adds it to, and stays in the owner's", () =>
  serving(
    Effect.gen(function* () {
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      const { link } = yield* pairing;
      const leave = Option.some({ kind: "leave", externalId: "-100" });

      expect(yield* answer(bot.username, added(7))).toEqual(leave);

      yield* answer(bot.username, start(`/start ${codeOf(link)}`));

      expect(yield* answer(bot.username, added(7))).toEqual(Option.none());
      expect(
        yield* answer(bot.username, added(7, "kicked", "administrator", "supergroup")),
      ).toEqual(Option.none());
      expect(yield* answer(bot.username, added(7, "left", "administrator", "channel"))).toEqual(
        Option.none(),
      );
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
        const family = { token: Redacted.make("456:fake"), username: "lumkin_family_bot" };

        yield* telegram.connect(bot);
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        yield* telegram.connect(bot);

        yield* post("/threads/main/messages", {
          content: [{ type: "text", text: "Use my family bot instead" }],
        });
        yield* asked;
        expect(yield* status).toEqual({
          bot: "lumkin_home_bot",
          paired: true,
          largeFiles: false,
          groupPrivacy: false,
        });

        yield* telegram.connect(family);
        expect(yield* status).toEqual({
          bot: "lumkin_family_bot",
          paired: false,
          largeFiles: false,
          groupPrivacy: false,
        });
        expect(yield* answer(family.username, added(7))).toEqual(
          Option.some({ kind: "leave", externalId: "-100" }),
        );

        const { username, link } = yield* pairing;
        expect(username).toBe("lumkin_family_bot");
        expect(yield* answer(username, start(`/start ${codeOf(link)}`))).toEqual(
          Option.some({ kind: "reply", externalId: "7", text: en.channelPaired }),
        );
        expect(yield* status).toEqual({
          bot: "lumkin_family_bot",
          paired: true,
          largeFiles: false,
          groupPrivacy: false,
        });
        yield* finishedTurn;
      }),
    ),
);

it.live(
  "puts the owner's direct messages in a thread of their own, and nothing from anyone else",
  () =>
    serving(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));

        const thursday = message(10, { text: "Can you check Thursday?" });
        for (const update of [
          thursday,
          thursday,
          message(11, { poll: { id: "p1" }, caption: "Watch this" }),
          message(12, { sticker: { file_id: "s1" } }),
          message(13, { text: "/start" }),
          message(14, { text: "hi" }, { from: 8, chat: 8 }),
          message(15, { text: "hi all" }, { chat: -100, type: "group" }),
        ]) {
          expect(yield* answer(bot.username, update)).toEqual(Option.none());
        }

        const threads = yield* sql<{ readonly id: string; readonly threadId: string }>`
        select id, thread_id as threadId from external_threads
        where provider = 'telegram' and external_id = '7' and audience = 'private'
      `;
        expect(threads).toHaveLength(1);
        expect(
          yield* sql`select count(*) as count from external_threads`.pipe(
            Effect.map(([row]) => row?.count),
          ),
        ).toBe(1);

        const [external] = threads;
        const { id, threadId } = external ?? { id: "", threadId: "" };
        const said = yield* sql<{ readonly author: string; readonly text: string }>`
        select author, text from (
          select 0 as waits, seq, json_extract(data, '$.authorId') as author,
            json_extract(data, '$.content[0].text') as text
          from events where thread_id = ${threadId} and type = 'input'
          union all
          select 1, seq, json_extract(data, '$.authorId'), json_extract(data, '$.content[0].text')
          from queue where thread_id = ${threadId}
        ) order by waits, seq
      `;
        expect(said).toEqual([
          { author: owner, text: "Can you check Thursday?" },
          { author: owner, text: "[sent a poll] Watch this" },
          { author: owner, text: "[sent a sticker]" },
        ]);

        const recorded = yield* sql<{ readonly externalId: string; readonly payload: string }>`
        select external_id as externalId, payload from external_messages
        where external_thread_id = ${id} and direction = 'in' order by seq
      `;
        expect(recorded.map(({ externalId }) => externalId)).toEqual(["10", "11", "12"]);
        expect(JSON.parse(recorded[0]?.payload ?? "")).toEqual({
          message_id: 10,
          date: 1797500000,
          chat: { id: 7, type: "private" },
          from: { id: 7, is_bot: false, first_name: "Thomas" },
          text: "Can you check Thursday?",
        });
      }),
    ),
);

it.live(
  "saves what's said in the owner's groups, without starting a turn or keeping any other",
  () =>
    serving(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));

        const group = { chat: -100, type: "group" };
        const upgraded = { chat: -1001, type: "supergroup" };
        const dinner = message(20, { text: "Dinner on Friday?" }, { ...group, from: 8 });

        yield* answer(bot.username, message(19, { text: "Too early" }, group));
        yield* answer(bot.username, added(7));
        for (const update of [
          dinner,
          dinner,
          message(21, { photo: [{ file_id: "p1", width: 1, height: 1 }] }, group),
          message(1, { migrate_from_chat_id: -100 }, upgraded),
          message(2, { text: "Not Thai again" }, { ...upgraded, from: 9 }),
          message(3, { text: "A stranger's group" }, { chat: -200, type: "group" }),
          message(4, { migrate_from_chat_id: -200 }, { chat: -2001, type: "supergroup" }),
        ]) {
          expect(yield* answer(bot.username, update)).toEqual(Option.none());
        }

        expect(
          yield* sql`
          select external_threads.external_id as chat, external_threads.audience,
            external_messages.external_id as message, queue_id as queued,
            json_extract(payload, '$.from.id') as writer, json_extract(payload, '$.text') as text
          from external_messages
          join external_threads on external_threads.id = external_messages.external_thread_id
          order by external_messages.seq
        `,
        ).toEqual([
          {
            chat: "-1001",
            audience: "shared",
            message: expect.stringMatching(/^before:/),
            queued: null,
            writer: 8,
            text: "Dinner on Friday?",
          },
          {
            chat: "-1001",
            audience: "shared",
            message: expect.stringMatching(/^before:/),
            queued: null,
            writer: 7,
            text: null,
          },
          { chat: "-1001", audience: "shared", message: "1", queued: null, writer: 7, text: null },
          {
            chat: "-1001",
            audience: "shared",
            message: "2",
            queued: null,
            writer: 9,
            text: "Not Thai again",
          },
        ]);
        expect(yield* sql`select id from queue`).toEqual([]);
        expect(yield* sql`select id from events`).toEqual([]);
      }),
    ),
);

it.live("writes in a group again once it's added back", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const blocked = Effect.map(
        sql`select blocked_at is not null as blocked from external_threads
          where external_id = '-100'`,
        ([row]) => row?.["blocked"],
      );
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, added(7));

      yield* setBlocked("telegram", "-100", true);
      expect(yield* blocked).toBe(1);
      yield* answer(bot.username, added(7, "kicked"));
      expect(yield* blocked).toBe(0);
    }),
  ),
);

it.live(
  "keeps a group's thread, folder and reminders when Telegram upgrades it, whichever update comes first",
  () =>
    serving(
      Effect.gen(function* () {
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));

        const joined = (chat: number, type: string) =>
          update({
            update_id: 2,
            my_chat_member: {
              chat: { id: chat, type },
              from: { id: 7 },
              old_chat_member: { status: "left" },
              new_chat_member: { status: "member" },
            },
          });
        const folderOf = Effect.fnUntraced(function* (chat: number) {
          const { threadId } = yield* Effect.flatMap(
            findThread("telegram", String(chat)),
            Effect.fromOption,
          );
          const { forThread } = yield* Environments;

          return { threadId, folder: (yield* forThread(threadId)).cwd };
        });

        for (const [chat, upgraded, addedFirst] of [
          [-100, -1001, false],
          [-200, -1002, true],
        ] as const) {
          yield* answer(bot.username, joined(chat, "group"));
          const before = yield* folderOf(chat);
          const { id } = yield* threadFor("telegram", String(chat), "shared");

          yield* recordReceived({ externalThreadId: id, externalId: "2", payload: "Before." });

          if (addedFirst) {
            yield* answer(bot.username, joined(upgraded, "supergroup"));
          }
          const migrated = message(
            1,
            { migrate_from_chat_id: chat },
            { chat: upgraded, type: "supergroup" },
          );

          yield* answer(bot.username, migrated);
          expect(yield* folderOf(upgraded)).toEqual(before);
          yield* answer(bot.username, migrated);
          expect(yield* folderOf(upgraded)).toEqual(before);
          expect(yield* findThread("telegram", String(chat))).toEqual(Option.none());
          expect(yield* recordedAs(id, "2")).toEqual(Option.none());
        }
        expect((yield* folderOf(-1001)).folder).not.toBe((yield* folderOf(-1002)).folder);
      }),
    ),
);

it.live(
  "answers in a group when tagged or replied to, after the last ten messages and the one replied to",
  () =>
    serving(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        yield* answer(bot.username, added(7));

        const group = { chat: -100, type: "group" };
        const mei = { from: { id: 8, is_bot: false, first_name: "Mei" } };
        const ana = { from: { id: 9, is_bot: false, first_name: "Ana" } };
        const handle = `@${bot.username}`;
        const tagged = (id: number, text: string, more: Record<string, unknown> = {}) =>
          message(
            id,
            {
              ...ana,
              text,
              entities: [{ type: "mention", offset: 0, length: handle.length }],
              ...more,
            },
            group,
          );
        const words = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
        const chatter = [...words, "ten", "eleven", "twelve"].map((text, index) =>
          message(index + 1, { ...mei, text }, group),
        );
        const where = tagged(20, `${handle} where should we eat?`);
        const topic = { message_id: 50, ...ana, forum_topic_created: { name: "Trip" } };

        for (const update of [
          ...chatter,
          where,
          where,
          tagged(21, `${handle} what about this?`, {
            reply_to_message: { message_id: 1, ...mei, text: "one" },
          }),
          message(
            22,
            {
              ...ana,
              text: "Thanks",
              reply_to_message: {
                message_id: 30,
                from: { id: 123, is_bot: true, first_name: "Lumkin", username: bot.username },
                text: "Try Burnt Ends.",
              },
            },
            group,
          ),
          message(
            23,
            {
              ...ana,
              text: `/help${handle}`,
              entities: [{ type: "bot_command", offset: 0, length: 5 + handle.length }],
            },
            group,
          ),
          message(
            24,
            {
              ...mei,
              text: "@someone_else hi",
              entities: [{ type: "mention", offset: 0, length: 13 }],
            },
            group,
          ),
          message(
            25,
            {
              ...mei,
              text: "In the trip topic",
              is_topic_message: true,
              message_thread_id: 50,
              reply_to_message: topic,
            },
            group,
          ),
          tagged(26, `${handle} plan the trip`, {
            is_topic_message: true,
            message_thread_id: 50,
            reply_to_message: topic,
          }),
          tagged(27, `${handle} and this one?`, {
            reply_to_message: { message_id: 3, ...mei, text: "three" },
          }),
        ]) {
          expect(yield* answer(bot.username, update)).toEqual(Option.none());
        }

        const [external] = yield* sql<{ readonly threadId: string }>`
          select thread_id as threadId from external_threads where external_id = '-100'
        `;
        const said = yield* sql<{ readonly name: string | null; readonly text: string }>`
          select name, text from (
            select 0 as waits, seq, json_extract(data, '$.authorName') as name,
              json_extract(data, '$.content[0].text') as text
            from events where thread_id = ${external?.threadId ?? ""} and type = 'input'
            union all
            select 1, seq, json_extract(data, '$.authorName'), json_extract(data, '$.content[0].text')
            from queue where thread_id = ${external?.threadId ?? ""}
          ) order by waits, seq
        `;

        expect(said).toEqual([
          ...[
            "three",
            "four",
            "five",
            "six",
            "seven",
            "eight",
            "nine",
            "ten",
            "eleven",
            "twelve",
          ].map((text) => ({ name: "Mei", text })),
          { name: "Ana", text: `${handle} where should we eat?` },
          { name: "Mei", text: "one" },
          { name: "Ana", text: `${handle} what about this?` },
          { name: "Ana", text: "Thanks" },
          { name: "Ana", text: `/help${handle}` },
          { name: "Mei", text: "@someone_else hi" },
          { name: "Mei", text: "In the trip topic" },
          { name: "Ana", text: `${handle} plan the trip` },
          { name: "Ana", text: `${handle} and this one?` },
        ]);
        expect(
          yield* sql`
            select external_id as message from external_messages
            where direction = 'in' and queue_id is null order by seq
          `,
        ).toEqual([{ message: "2" }]);
      }),
      [{ id: "answer", reply: [{ type: "text", text: "Noted." }] }],
    ),
);

const slowly = [
  { id: "slow", reply: [{ type: "text", text: "Too late." }], timing: { ttftMs: 30_000 } },
];

const lastTurn = (threadId: string) =>
  soon(
    readEvents(threadId).pipe(
      Effect.map((events) => events.at(-1)),
      Effect.filterOrFail((event) => event?.type === "turn-finished"),
      Effect.map((event) => event?.data),
    ),
  );

const threadOf = (chat: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly threadId: string }>`
      select thread_id as threadId from external_threads where external_id = ${chat}
    `.pipe(Effect.map(([row]) => row?.threadId ?? "")),
  );

it.live(
  "stops a reply when the owner writes stop, which is a message like any other after it",
  () =>
    serving(
      (url) =>
        Effect.gen(function* () {
          yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
          yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
          yield* answer(bot.username, message(10, { text: "Plan a trip" }));
          yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length === 1));

          expect(yield* answer(bot.username, message(11, { text: "Stop." }))).toEqual(
            Option.some({ kind: "reply", externalId: "7", text: en.threadStopped }),
          );
          const threadId = yield* threadOf("7");

          expect(yield* lastTurn(threadId)).toEqual({ reason: "stopped" });
          expect(yield* inputsOf(threadId)).toEqual([[{ type: "text", text: "Plan a trip" }]]);

          expect(yield* answer(bot.username, message(12, { text: "stop" }))).toEqual(Option.none());
          expect(yield* inputsOf(threadId)).toHaveLength(2);
        }),
      slowly,
    ),
);

it.live(
  "stops a reply in a group for anyone who tells Lumkin to, and nobody talking to others",
  () =>
    serving(
      (url) =>
        Effect.gen(function* () {
          yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
          yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
          yield* answer(bot.username, added(7));

          const group = { chat: -100, type: "group" };
          const mei = { from: { id: 8, is_bot: false, first_name: "Mei" } };
          const handle = `@${bot.username}`;
          const tagged = (id: number, text: string) =>
            message(
              id,
              {
                ...mei,
                text: `${handle} ${text}`,
                entities: [{ type: "mention", offset: 0, length: handle.length }],
              },
              group,
            );
          const toLumkin = {
            reply_to_message: {
              message_id: 30,
              from: { id: 123, is_bot: true, first_name: "Lumkin", username: bot.username },
              text: "Try Burnt Ends.",
            },
          };
          const asked = (count: number) =>
            soon(Effect.filterOrFail(calls(url), (asked) => asked.length === count));

          yield* answer(bot.username, message(20, { text: "Where to eat?", ...toLumkin }, group));
          yield* asked(1);
          const threadId = yield* threadOf("-100");

          for (const update of [
            message(21, { ...mei, text: "stop" }, group),
            tagged(22, "stop by the shop too"),
          ]) {
            expect(yield* answer(bot.username, update)).toEqual(Option.none());
          }
          expect((yield* readEvents(threadId)).some(({ type }) => type === "turn-finished")).toBe(
            false,
          );

          const stopping = Option.some({
            kind: "reply",
            externalId: "-100",
            text: en.threadStopped,
          });

          expect(yield* answer(bot.username, tagged(23, "stop"))).toEqual(stopping);
          yield* asked(2);
          expect(
            yield* answer(bot.username, message(24, { ...mei, text: "STOP!", ...toLumkin }, group)),
          ).toEqual(stopping);
          expect(yield* lastTurn(threadId)).toEqual({ reason: "stopped" });
        }),
      slowly,
    ),
);

it.live("keeps when a message was sent and who it was forwarded from", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, added(7));

      const group = { chat: -100, type: "group" };
      const handle = `@${bot.username}`;

      for (const [index, forward_origin] of [
        { type: "user", sender_user: { id: 8, first_name: "Mei", last_name: "Lin" } },
        { type: "user", sender_user: { id: 9, first_name: "Ana" } },
        { type: "hidden_user", sender_user_name: "Chanel" },
        { type: "chat", sender_chat: { id: -300, type: "group", title: "Climbing" } },
        { type: "channel", chat: { id: -400, type: "channel", title: "News" }, message_id: 3 },
        { type: "something new" },
        undefined,
      ].entries()) {
        yield* answer(
          bot.username,
          message(10 + index, {
            text: `Message ${index}`,
            ...(forward_origin === undefined ? {} : { forward_origin }),
          }),
        );
      }
      yield* answer(
        bot.username,
        message(
          20,
          { text: "Ryokan", forward_origin: { type: "hidden_user", sender_user_name: "Ken" } },
          { ...group, from: 8 },
        ),
      );
      yield* answer(
        bot.username,
        message(
          21,
          {
            text: `${handle} is it any good?`,
            entities: [{ type: "mention", offset: 0, length: handle.length }],
          },
          group,
        ),
      );

      expect(
        yield* sql`
          select text, forwarded, at from (
            select 0 as waits, seq, json_extract(data, '$.content[0].text') as text,
              json_extract(data, '$.forwardedFrom') as forwarded,
              json_extract(data, '$.receivedAt') as at
            from events where type = 'input'
            union all
            select 1, seq, json_extract(data, '$.content[0].text'),
              json_extract(data, '$.forwardedFrom'),
              json_extract(data, '$.receivedAt')
            from queue
          ) order by text
        `,
      ).toEqual(
        [
          { text: `${handle} is it any good?`, forwarded: null },
          { text: "Message 0", forwarded: "Mei Lin" },
          { text: "Message 1", forwarded: "Ana" },
          { text: "Message 2", forwarded: "Chanel" },
          { text: "Message 3", forwarded: "Climbing" },
          { text: "Message 4", forwarded: "News" },
          { text: "Message 5", forwarded: "unknown" },
          { text: "Message 6", forwarded: null },
          { text: "Ryokan", forwarded: "Ken" },
        ].map((message) => ({ ...message, at: 1797500000000 })),
      );
    }),
    [{ id: "answer", reply: [{ type: "text", text: "Noted." }] }],
  ),
);

const bytes = (text: string) => new TextEncoder().encode(text);

const hosted = {
  "photo-small": { path: "photos/file_1.jpg", bytes: bytes("small picture") },
  "photo-large": { path: "photos/file_2.jpg", bytes: bytes("large picture") },
  voice: { path: "voice/file_9.oga", bytes: bytes("a recording") },
  song: { path: "music/file_10.mp3", bytes: bytes("a song") },
  walk: { path: "videos/file_11.mp4", bytes: bytes("a walk") },
  round: { path: "video_notes/file_12.mp4", bytes: bytes("a round one") },
  wave: { path: "animations/file_13.mp4", bytes: bytes("a wave") },
  plan: { path: "documents/file_3.pdf", bytes: bytes("%PDF-1.4 the plan") },
  notes: { path: "documents/file_4.txt", bytes: bytes("Pack the tent.\nBuy gas.") },
  slow: { path: "documents/file_5.bin", bytes: bytes("the first part"), stalls: true },
};

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const Called = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({ parts: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) }),
  ),
});

const inputsOf = (threadId: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ readonly content: string }>`
      select content from (
        select 0 as waits, seq, json_extract(data, '$.content') as content
        from events where thread_id = ${threadId} and type = 'input'
        union all
        select 1, seq, json_extract(data, '$.content') from queue where thread_id = ${threadId}
      ) order by waits, seq
    `.pipe(
      Effect.map((rows) =>
        rows.map(({ content }) =>
          JSON.parse(content, (key, value) => (key === "transcript" ? undefined : value)),
        ),
      ),
    ),
  );

const downloaded = (threadId: string) =>
  soon(
    Effect.filterOrFail(
      inputsOf(threadId),
      (inputs) => !JSON.stringify(inputs).includes('"awaited"'),
    ),
  ).pipe(TestClock.withLive);

it.live("answers one chat while a file in another is still downloading", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramApi(Redacted.value(bot.token), {
      slow: { path: "documents/slow.pdf", bytes: bytes("%PDF-1.4"), stalls: true },
    });

    yield* serving(
      Effect.gen(function* () {
        const { threadId } = yield* inFamily;
        const tag = `@${bot.username}`;

        yield* answer(
          bot.username,
          message(11, { document: { file_id: "slow", file_name: "slow.pdf" } }),
        );
        yield* answer(
          bot.username,
          message(
            12,
            {
              text: `${tag} hello`,
              entities: [{ type: "mention", offset: 0, length: tag.length }],
            },
            { chat: -100, type: "group", title: "The Lims" },
          ),
        );
        yield* soon(
          Effect.filterOrFail(readEvents(threadId), (events) =>
            events.some(({ type }) => type === "model-responded"),
          ),
        );
        const own = yield* threadFor("telegram", "7", "private");

        expect(yield* inputsOf(own.threadId)).toMatchObject([
          [{ type: "file", name: "slow.pdf", awaited: true }],
        ]);
      }),
      [{ id: "reply", reply: [{ type: "text", text: "Hello." }] }],
      api.url,
    );
  }).pipe(Effect.scoped),
);

const storedText = (hash: string) =>
  Effect.flatMap(FileStore, ({ get }) =>
    Stream.runCollect(Stream.decodeText(get(hash))).pipe(Effect.map((chunks) => chunks.join(""))),
  );

it.live(
  "downloads the owner's photos and documents into files the model reads, and keeps the ones it couldn't get to fetch later",
  () =>
    Effect.gen(function* () {
      const api = yield* startTelegramApi(Redacted.value(bot.token), hosted);

      yield* serving(
        (url) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
            yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));

            for (const update of [
              message(11, {
                photo: [
                  { file_id: "photo-small", width: 90, height: 60, file_size: 13 },
                  { file_id: "photo-large", width: 1280, height: 853, file_size: 13 },
                ],
                caption: "Look at this",
              }),
              message(12, {
                document: {
                  file_id: "plan",
                  file_name: "plan.pdf",
                  mime_type: "application/pdf",
                  file_size: 17,
                },
              }),
              message(13, {
                document: { file_id: "notes", file_name: "notes.txt", mime_type: "text/plain" },
                caption: "For the trip",
              }),
              message(14, {
                document: {
                  file_id: "film",
                  file_name: "trip.mov",
                  mime_type: "video/quicktime",
                  file_size: 25 * 1024 ** 2,
                },
                caption: "Our trip",
              }),
              message(15, { document: { file_id: "gone", file_name: "old.zip" } }),
              message(17, {
                voice: { file_id: "voice", duration: 72, mime_type: "audio/ogg", file_size: 10 },
                caption: "Listen to this",
              }),
              message(18, {
                audio: { file_id: "song", duration: 185, title: "Our song", file_size: 6 },
              }),
              message(19, { video: { file_id: "walk", duration: 14, width: 1080, height: 1920 } }),
              message(20, { video_note: { file_id: "round", duration: 9, length: 384 } }),
              message(21, {
                animation: { file_id: "wave", duration: 2, width: 320, height: 240 },
                document: { file_id: "wave", file_name: "wave.mp4", mime_type: "video/mp4" },
              }),
              message(22, { video: { file_id: "walk", duration: 14, width: 0, height: 0 } }),
              message(16, { document: { file_id: "slow", file_name: "big.bin", file_size: 4096 } }),
              message(26, {
                document: { file_id: "backup", file_name: "backup.zip", file_size: 3 * 1024 ** 3 },
              }),
            ]) {
              expect(yield* answer(bot.username, update)).toEqual(Option.none());
            }

            const [linked] = yield* sql<{ readonly threadId: string }>`
              select thread_id as threadId from external_threads where external_id = '7'
            `;
            const inputs = yield* givingUpOnStalls(api, downloaded(linked?.threadId ?? ""));
            const origin = (message: number, file: string) => ({
              source: "telegram",
              ref: { chat: 7, message, file },
            });
            const file = (
              name: string,
              mediaType: string,
              text: string,
              from: ReturnType<typeof origin>,
            ) => ({
              type: "file",
              hash: sha256(text),
              mediaType,
              size: bytes(text).length,
              name,
              origin: from,
            });

            expect(inputs).toEqual([
              [
                { type: "text", text: "Look at this" },
                file("photo.jpg", "image/jpeg", "large picture", origin(11, "photo-large")),
              ],
              [file("plan.pdf", "application/pdf", "%PDF-1.4 the plan", origin(12, "plan"))],
              [
                { type: "text", text: "For the trip" },
                file("notes.txt", "text/plain", "Pack the tent.\nBuy gas.", origin(13, "notes")),
              ],
              [
                { type: "text", text: "Our trip" },
                {
                  type: "file",
                  mediaType: "video/quicktime",
                  size: 25 * 1024 ** 2,
                  name: "trip.mov",
                  origin: origin(14, "film"),
                },
              ],
              [
                {
                  type: "file",
                  mediaType: "application/octet-stream",
                  name: "old.zip",
                  origin: origin(15, "gone"),
                },
              ],
              [
                { type: "text", text: "Listen to this" },
                {
                  type: "file",
                  hash: sha256("a recording"),
                  mediaType: "audio/ogg",
                  size: 11,
                  seconds: 72,
                  recorded: true,
                  origin: origin(17, "voice"),
                },
              ],
              [
                {
                  ...file("Our song", "audio/mpeg", "a song", origin(18, "song")),
                  seconds: 185,
                },
              ],
              [
                {
                  type: "file",
                  hash: sha256("a walk"),
                  mediaType: "video/mp4",
                  size: 6,
                  seconds: 14,
                  dimensions: { width: 1080, height: 1920 },
                  origin: origin(19, "walk"),
                },
              ],
              [
                {
                  type: "file",
                  hash: sha256("a round one"),
                  mediaType: "video/mp4",
                  size: 11,
                  seconds: 9,
                  recorded: true,
                  dimensions: { width: 384, height: 384 },
                  origin: origin(20, "round"),
                },
              ],
              [
                {
                  type: "file",
                  hash: sha256("a wave"),
                  mediaType: "video/mp4",
                  size: 6,
                  name: "wave.mp4",
                  dimensions: { width: 320, height: 240 },
                  origin: origin(21, "wave"),
                },
              ],
              [
                {
                  type: "file",
                  hash: sha256("a walk"),
                  mediaType: "video/mp4",
                  size: 6,
                  seconds: 14,
                  origin: origin(22, "walk"),
                },
              ],
              [
                {
                  type: "file",
                  mediaType: "application/octet-stream",
                  size: 4096,
                  name: "big.bin",
                  origin: origin(16, "slow"),
                },
              ],
              [
                {
                  type: "file",
                  mediaType: "application/octet-stream",
                  size: 3 * 1024 ** 3,
                  name: "backup.zip",
                  overLimit: 1024 ** 3,
                  origin: origin(26, "backup"),
                },
              ],
            ]);
            expect(api.looked.toSorted()).toEqual([
              "gone",
              "notes",
              "photo-large",
              "plan",
              "round",
              "slow",
              "song",
              "voice",
              "walk",
              "walk",
              "wave",
            ]);
            expect(yield* storedText(inputs[0]?.[1]?.hash ?? "")).toBe("large picture");

            const parts = yield* soon(
              calls(url).pipe(
                Effect.map((made) => made.at(-1)),
                Effect.flatMap(Schema.decodeUnknownEffect(Called)),
                Effect.map(({ messages }) => messages.flatMap(({ parts }) => parts)),
                Effect.filterOrFail((parts) =>
                  parts.some(({ text }) => typeof text === "string" && text.includes("backup.zip")),
                ),
              ),
            ).pipe(TestClock.withLive);
            expect(parts).toContainEqual(
              expect.objectContaining({
                type: "file",
                mediaType: "image/jpeg",
                sha256: sha256("large picture"),
              }),
            );
            expect(parts).toContainEqual(
              expect.objectContaining({
                type: "file",
                mediaType: "application/pdf",
                name: "plan.pdf",
                sha256: sha256("%PDF-1.4 the plan"),
              }),
            );
            expect(parts).toContainEqual({
              type: "text",
              text: expect.stringMatching(
                /^The file "notes\.txt" \(text\/plain, 23 bytes\), at attachments\/[0-9a-f]{8}\/notes\.txt:\nPack the tent\.\nBuy gas\.\n<\/message>$/,
              ),
            });
            expect(parts).toContainEqual({
              type: "text",
              text: expect.stringMatching(
                /^<message id="(\d+)" at="Thu 2026-12-17T\d\d:33[+Z][^"]*">\nThe file "old\.zip" \(application\/octet-stream, size unknown\) isn't downloaded yet\. To try again: thread__fetch_files\(\{"from_messages":\[\1\]\}\)\n<\/message>$/,
              ),
            });
            expect(parts).toContainEqual({
              type: "text",
              text: expect.stringMatching(
                /^A recorded message \(audio\/ogg, 1:12 long, 11 bytes\), at attachments\/[0-9a-f]{8}\/file\. You can't listen to it, because transcribing audio isn't set up\..+Once it's on: thread__transcribe\(\{"from_messages":\[\d+\]\}\)\n<\/message>$/,
              ),
            });
            expect(parts).toContainEqual({
              type: "text",
              text: expect.stringContaining(
                `The file "backup.zip" (application/octet-stream, 3221225472 bytes) is too large. Lumkin takes files up to 1 GB.`,
              ),
            });
            expect(parts).toContainEqual({
              type: "text",
              text: expect.stringMatching(
                /^The file "trip\.mov" \(video\/quicktime, 26214400 bytes\) isn't downloaded yet\. To try again: thread__fetch_files\(\{"from_messages":\[\d+\]\}\)\n<\/message>$/,
              ),
            });
          }),
        [{ id: "reply", reply: [{ type: "text", text: "Got it." }] }],
        api.url,
      );
    }).pipe(Effect.provide(TestClock.layer()), Effect.scoped),
);

const long = `**Booked.** ${"Thursday works. ".repeat(200).trim()}\n\n${"Friday too. ".repeat(250).trim()}`;

const membership = (from: string, to: string) =>
  update({
    update_id: 3,
    my_chat_member: {
      chat: { id: 7, type: "private" },
      from: { id: 7 },
      old_chat_member: { status: from },
      new_chat_member: { status: to },
    },
  });

it.live(
  "hands each finished reply to Telegram once, in parts, and stops while the owner blocks the bot",
  () =>
    serving(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        yield* answer(bot.username, message(10, { text: "Can you book Thursday?" }));

        const [linked] = yield* sql<{ readonly threadId: string }>`
        select thread_id as threadId from external_threads where external_id = '7'
      `;
        const threadId = linked?.threadId ?? "";
        const next = nextOnTelegram(threadId);
        const replied = soon(
          next.pipe(
            Effect.filterOrFail(Option.isSome),
            Effect.map(({ value }) => value),
            Effect.filterOrFail((value) => value.kind === "reply"),
          ),
        );

        const first = yield* replied;
        expect(first).toMatchObject({ externalId: "7", index: 0 });
        expect(first.part.html.startsWith("<b>Booked.</b> Thursday works.")).toBe(true);
        expect(first.part.plain.startsWith("Booked. Thursday works.")).toBe(true);
        expect(Option.map(yield* linkedState("telegram", threadId), isTyping)).toEqual(
          Option.some(false),
        );

        yield* recordSent({
          externalThreadId: first.externalThreadId,
          externalId: "20",
          eventId: first.eventId,
          part: 0,
        });
        const second = yield* replied;
        expect(second).toMatchObject({ eventId: first.eventId, index: 1 });
        expect(second.part.plain).toBe("Friday too. ".repeat(250).trim());

        yield* recordSent({
          externalThreadId: first.externalThreadId,
          externalId: "21",
          eventId: first.eventId,
          part: 1,
        });
        expect(yield* next).toEqual(Option.none());

        yield* answer(bot.username, membership("member", "kicked"));
        yield* sendMessage(threadId, owner, [{ type: "text", text: "And Friday?" }]);
        const answered = soon(
          sql<{ readonly count: number }>`
          select count(*) as count from events
          where thread_id = ${threadId} and type = 'turn-finished'
        `.pipe(Effect.filterOrFail(([row]) => row?.count === 2)),
        );
        yield* answered;
        expect(yield* next).toEqual(Option.none());

        yield* answer(bot.username, membership("kicked", "member"));
        const third = yield* replied;
        expect(third.eventId).not.toBe(first.eventId);
        expect(third.index).toBe(0);
      }),
      [{ id: "reply", match: { hasToolResult: false }, reply: [{ type: "text", text: long }] }],
    ),
);

it.live(
  "writes to the owner again once they write or pair, without being told they unblocked it",
  () =>
    serving(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const blocked = Effect.map(
          sql<{ readonly blocked: number }>`
          select blocked_at is not null as blocked from external_threads where external_id = '7'
        `,
          ([row]) => row?.blocked,
        );

        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        yield* answer(bot.username, message(10, { text: "Hello." }));

        yield* setBlocked("telegram", "7", true);
        yield* answer(bot.username, message(11, { text: "Still there?" }));
        expect(yield* blocked).toBe(0);

        yield* setBlocked("telegram", "7", true);
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        expect(yield* blocked).toBe(0);
      }),
    ),
);

it.live("keeps trying to save a message for a minute, then asks for it again and goes on", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const telegram = yield* Telegram;
      const { threadId } = yield* inFamily;
      const told: Array<readonly [string, string]> = [];
      const channel: Channel = {
        ...channelThrough(telegram, { ...bot, refused: false }),
        reply: (externalId, text) => Effect.sync(() => void told.push([externalId, text])),
      };
      const inThe = { chat: -100, type: "group", title: "The Lims" };
      const tag = `@${bot.username}`;
      const tagged = (id: number, text: string) =>
        message(
          id,
          {
            text: `${tag} ${text}`,
            entities: [{ type: "mention", offset: 0, length: tag.length }],
          },
          inThe,
        );
      const arrive = (...updates: ReadonlyArray<Update>) =>
        handle(
          channel,
          updates.flatMap((each) => Option.toArray(arrivedIn(bot.username, each))),
        );
      const secondsPass = Effect.forever(
        Effect.andThen(sql`select 1`, TestClock.adjust("1 second")),
      );
      const inputs = Effect.map(
        sql<{ readonly data: string }>`
          select data from queue where kind = 'message'
          union all select data from events where type = 'input'
        `,
        (rows) => rows.map(({ data }) => data).join(),
      );
      const breaks = sql`create trigger full before insert on queue
        begin select raise(abort, 'The disk is full'); end`;

      yield* breaks;
      yield* arrive(
        message(20, { text: "Book Thursday." }),
        message(21, { text: "At seven." }),
        message(22, { text: "Just us talking." }, inThe),
        tagged(23, "what's on?"),
      ).pipe(Effect.raceFirst(secondsPass), Effect.provide(TestClock.layer()));
      expect(told.toSorted(([a], [b]) => a.localeCompare(b))).toEqual([
        ["-100", en.channelNotSaved],
        ["7", en.channelNotSaved],
      ]);
      expect(yield* inputs).not.toContain("Thursday");

      told.length = 0;
      const saving = yield* Effect.forkScoped(arrive(tagged(24, "and tomorrow?")));

      yield* Effect.sleep("200 millis");
      yield* sql`drop trigger full`;
      yield* Fiber.join(saving);
      expect(told).toEqual([]);
      yield* soon(Effect.filterOrFail(inputs, (all) => all.includes("and tomorrow?")));
      expect((yield* readEvents(threadId)).length).toBeGreaterThan(0);
    }),
  ),
);

const pressing = (id: number, from: number, data: string) =>
  update({ update_id: id, callback_query: { id: `press-${id}`, from: { id: from }, data } });

it.live(
  "sends an open ask as a card once, answers its Not now from the owner, and closes it after",
  () =>
    serving(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        yield* answer(bot.username, message(10, { text: "What's the weather today?" }));

        const [linked] = yield* sql<{ readonly id: string; readonly threadId: string }>`
        select id, thread_id as threadId from external_threads where external_id = '7'
      `;
        const { id: externalThreadId, threadId } = linked ?? { id: "", threadId: "" };
        const ask = yield* soon(
          firstOpenAsk(threadId).pipe(
            Effect.filterOrFail(Option.isSome),
            Effect.map(({ value }) => value),
          ),
        );
        expect(ask.ask).toMatchObject({ kind: "google" });
        expect(Option.map(yield* linkedState("telegram", threadId), isTyping)).toEqual(
          Option.some(false),
        );

        const card = cardFor(en, ask, "https://lumkin.example");
        expect(card.buttons[0]?.[1]).toEqual({
          text: "Set it up",
          url: `https://lumkin.example/asks/${ask.ask.id}`,
        });
        expect(yield* sentFor(ask.eventId)).toEqual(Option.none());
        yield* recordSent({
          externalThreadId,
          externalId: "30",
          eventId: ask.eventId,
          part: 0,
          payload: payloadFor(en, ask, card),
        });
        expect(yield* sentFor(ask.eventId)).toMatchObject({ value: { externalId: "30" } });
        expect(yield* answeredCards(externalThreadId)).toEqual([]);

        expect(yield* answer(bot.username, pressing(20, 8, `no:${ask.ask.id}`))).toEqual(
          Option.some({ kind: "acknowledge", id: "press-20" }),
        );
        expect(Option.isSome(yield* firstOpenAsk(threadId))).toBe(true);

        expect(yield* answer(bot.username, pressing(21, 7, `no:${ask.ask.id}`))).toEqual(
          Option.some({ kind: "acknowledge", id: "press-21" }),
        );
        const [answered] = yield* soon(
          answeredCards(externalThreadId).pipe(Effect.filterOrFail((cards) => cards.length > 0)),
        );
        expect(answered).toMatchObject({
          externalId: "30",
          accepted: false,
          closed: false,
        });
        expect(answered === undefined ? null : drawn(7, closedCard(en, answered)).text).toBe(
          `${drawn(7, card).text}\n\nNot now.`,
        );
        expect(yield* answer(bot.username, pressing(22, 7, `no:${ask.ask.id}`))).toEqual(
          Option.some({ kind: "acknowledge", id: "press-22" }),
        );

        yield* recordEdited(externalThreadId, answered?.externalId ?? "");
        expect(yield* answeredCards(externalThreadId)).toEqual([]);
      }),
      [
        {
          id: "connect",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__connect",
              arguments: { service: "google", message: "Connect google?" },
            },
          ],
        },
        { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Okay." }] },
      ],
    ),
);

const connections = HttpClient.get("/connections").pipe(
  Effect.flatMap((response) => response.json),
  Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Connection))),
  Effect.map((all) => all.filter(({ kind }) => kind === "telegram")),
);

it.live("marks a bot Telegram turned down, and clears it when the owner connects it again", () =>
  serving(
    Effect.gen(function* () {
      const telegram = yield* Telegram;

      const home = { kind: "telegram", account: bot.username, canReconnect: true };

      expect(yield* connections).toEqual([]);

      yield* telegram.connect(bot);
      expect(yield* connections).toEqual([]);

      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* telegram.refused(Redacted.make("123:an-older-token"));
      expect(yield* connections).toEqual([{ ...home, refused: false }]);

      yield* telegram.refused(bot.token);
      expect(yield* connections).toEqual([{ ...home, refused: true }]);

      yield* telegram.connect({ ...bot, token: Redacted.make("123:revoked-and-new") });
      expect(yield* connections).toEqual([{ ...home, refused: false }]);
    }),
  ),
);

it.live(
  "tells the owner on Telegram once when a turn fails, and the page until the model is connected again",
  () =>
    serving(
      (url) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const model = HttpClient.get("/connections").pipe(
            Effect.flatMap((response) => response.json),
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Connection))),
            Effect.map(
              (all) =>
                all.filter((each) => each.kind === "model").find(({ refused }) => refused)
                  ?.provider ?? null,
            ),
          );
          yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
          yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
          yield* answer(bot.username, message(10, { text: "Can you book Thursday?" }));

          const [linked] = yield* sql<{ readonly threadId: string }>`
          select thread_id as threadId from external_threads where external_id = '7'
        `;
          const threadId = linked?.threadId ?? "";
          const notice = yield* soon(
            nextOnTelegram(threadId).pipe(
              Effect.filterOrFail(Option.isSome),
              Effect.map(({ value }) => value),
            ),
          );

          expect(notice).toMatchObject({
            kind: "failed",
            externalId: "7",
            why: { reason: "AuthenticationError", provider: "openai_api" },
          });
          expect(yield* model).toBe("openai_api");

          yield* recordSent({
            externalThreadId: notice.externalThreadId,
            externalId: "40",
            eventId: notice.eventId,
            part: 0,
          });
          expect(yield* nextOnTelegram(threadId)).toEqual(Option.none());

          expect(
            (yield* post("/connections/openai", {
              url: `${url}/v1`,
              key: "new-key",
              model: "gpt-x",
            })).status,
          ).toBe(204);
          expect(yield* model).toBeNull();
        }),
      [{ id: "signed-out", error: { status: 401, message: "Who?" } }],
    ),
);

it.live("says once that no model is connected, and answers what waited once one is", () =>
  serving((url) =>
    Effect.gen(function* () {
      const threadIn = (chat: string) =>
        findThread("telegram", chat).pipe(
          Effect.map(Option.match({ onNone: () => "", onSome: ({ threadId }) => threadId })),
        );
      const said = Effect.fnUntraced(function* (chat: string) {
        return (yield* readEvents(yield* threadIn(chat))).flatMap(({ type, data }) =>
          type === "sent" || type === "input" ? [`${type}: ${JSON.stringify(data.content)}`] : [],
        );
      });

      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, added(7));
      yield* forgetProvider("openai_api");

      yield* answer(bot.username, message(10, { text: "Can you book Thursday?" }));
      yield* answer(bot.username, message(11, { text: "Hello?" }));
      const group = { chat: -100, type: "group", title: "The Lims" };
      const tag = `@${bot.username}`;

      yield* answer(bot.username, message(12, { text: "Dinner?" }, group));
      yield* answer(
        bot.username,
        message(
          13,
          {
            text: `${tag} what's on?`,
            entities: [{ type: "mention", offset: 0, length: tag.length }],
          },
          group,
        ),
      );
      const waiting = expect.stringContaining("no model is connected");

      yield* soon(Effect.filterOrFail(said("-100"), ({ length }) => length > 0));
      expect(yield* said("7")).toEqual([waiting]);
      expect(yield* said("-100")).toEqual([waiting]);

      yield* post("/connections/openai", { url: `${url}/v1`, key: "key", model: "gpt-x" });
      yield* soon(Effect.filterOrFail(said("7"), ({ length }) => length === 3));
      expect(yield* said("7")).toEqual([
        waiting,
        expect.stringContaining("Can you book Thursday?"),
        expect.stringContaining("Hello?"),
      ]);
    }),
  ),
);

it.live("closes the card of the last model disconnected, though nothing can reply", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, message(10, { text: "Disconnect OpenAI." }));

      const [linked] = yield* sql<{ readonly id: string; readonly threadId: string }>`
        select id, thread_id as threadId from external_threads where external_id = '7'
      `;
      const { id: externalThreadId, threadId } = linked ?? { id: "", threadId: "" };
      const ask = yield* soon(
        firstOpenAsk(threadId).pipe(
          Effect.filterOrFail(Option.isSome),
          Effect.map(({ value }) => value),
        ),
      );
      expect(ask.ask).toMatchObject({ from: { provider: "openai_api", inUse: true, next: null } });
      yield* recordSent({
        externalThreadId,
        externalId: "30",
        eventId: ask.eventId,
        part: 0,
        payload: payloadFor(en, ask, cardFor(en, ask, "https://lumkin.example")),
      });
      expect(yield* answeredCards(externalThreadId)).toEqual([]);

      yield* answer(bot.username, pressing(31, 7, `disconnect:${ask.ask.id}`));

      const [answered] = yield* answeredCards(externalThreadId);
      expect(answered).toMatchObject({ externalId: "30", accepted: true });
      expect(answered === undefined ? null : drawn(7, closedCard(en, answered)).text).toMatch(
        /\n\nDisconnected\.$/,
      );
    }),
    [
      {
        id: "disconnect",
        match: { hasToolResult: false },
        reply: [
          { type: "tool_call", name: "settings__disconnect", arguments: { service: "model" } },
        ],
      },
    ],
  ),
);

it.live("closes a card on Telegram when the owner tells Lumkin they don't need it", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, message(10, { text: "Read my email." }));

      const [linked] = yield* sql<{ readonly id: string; readonly threadId: string }>`
        select id, thread_id as threadId from external_threads where external_id = '7'
      `;
      const { id: externalThreadId, threadId } = linked ?? { id: "", threadId: "" };
      const ask = yield* soon(
        firstOpenAsk(threadId).pipe(
          Effect.filterOrFail(Option.isSome),
          Effect.map(({ value }) => value),
        ),
      );
      yield* recordSent({
        externalThreadId,
        externalId: "30",
        eventId: ask.eventId,
        part: 0,
        payload: payloadFor(en, ask, cardFor(en, ask, "https://lumkin.example")),
      });

      const finishedTurns = (count: number) =>
        soon(
          readEvents(threadId).pipe(
            Effect.filterOrFail(
              (events) => events.filter(({ type }) => type === "turn-finished").length === count,
            ),
          ),
        );

      yield* finishedTurns(1);
      yield* answer(bot.username, message(11, { text: "Never mind." }));
      const events = yield* finishedTurns(2);

      expect(events.filter(({ type }) => type === "answered").map(({ data }) => data)).toEqual([
        { toolCallId: ask.ask.toolCallId, answer: "declined", result: closedResult },
      ]);
      expect(yield* firstOpenAsk(threadId)).toEqual(Option.none());
      const [closed] = yield* answeredCards(externalThreadId);
      expect(closed === undefined ? null : drawn(7, closedCard(en, closed)).text).toMatch(
        /\n\nClosed\.$/,
      );
    }),
    [
      {
        id: "connect",
        times: 1,
        match: { textContains: "Read my email." },
        reply: [
          {
            type: "tool_call",
            name: "settings__connect",
            arguments: { service: "google", message: "Connect google?" },
          },
        ],
      },
      {
        id: "close",
        times: 1,
        match: { textContains: "Never mind." },
        reply: [{ type: "tool_call", name: "thread__close_card", arguments: {} }],
      },
      { id: "answer", reply: [{ type: "text", text: "Okay." }] },
    ],
  ),
);

it.live("disconnects Parallel when the owner presses its button on Telegram", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const parallel = yield* Parallel;
      yield* parallel.connect(Redacted.make("pk-test"));
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, message(10, { text: "Disconnect Parallel." }));

      const [linked] = yield* sql<{ readonly threadId: string }>`
        select thread_id as threadId from external_threads where external_id = '7'
      `;
      const threadId = linked?.threadId ?? "";
      const { ask } = yield* soon(
        firstOpenAsk(threadId).pipe(
          Effect.filterOrFail(Option.isSome),
          Effect.map(({ value }) => value),
        ),
      );
      expect(ask).toEqual({
        id: ask.id,
        toolCallId: ask.toolCallId,
        kind: "disconnect",
        from: { kind: "search", withKey: true },
      });

      yield* answer(bot.username, pressing(30, 8, `disconnect:${ask.id}`));
      expect(Option.isSome(yield* parallel.key)).toBe(true);

      expect(yield* answer(bot.username, pressing(31, 7, `disconnect:${ask.id}`))).toEqual(
        Option.some({ kind: "acknowledge", id: "press-31" }),
      );
      expect(yield* parallel.key).toEqual(Option.none());
      expect(yield* firstOpenAsk(threadId)).toEqual(Option.none());
    }),
    [
      {
        id: "disconnect",
        match: { hasToolResult: false },
        reply: [
          { type: "tool_call", name: "settings__disconnect", arguments: { service: "search" } },
        ],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Okay." }] },
    ],
  ),
);

it.live("deletes old copies of files only when the owner presses the button on Telegram", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { kept, update } = yield* Places;
      const place = {
        kind: "bucket",
        id: randomUUID(),
        name: "family",
        host: "s3.example",
      } as const;
      const step = Effect.map(kept, ({ step }) => step);

      yield* update(() => ({
        step: "moved",
        place,
        old: { kind: "server" },
        files: 3,
        size: 9,
        lost: 0,
      }));
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
      yield* answer(bot.username, message(10, { text: "Are my files moved?" }));

      const [linked] = yield* sql<{ readonly threadId: string }>`
        select thread_id as threadId from external_threads where external_id = '7'
      `;
      const { ask } = yield* soon(
        firstOpenAsk(linked?.threadId ?? "").pipe(
          Effect.filterOrFail(Option.isSome),
          Effect.map(({ value }) => value),
        ),
      );
      expect(ask.kind).toBe("files");

      yield* answer(bot.username, pressing(30, 8, `clear:${ask.id}`));
      expect(yield* step).toBe("moved");

      expect(yield* answer(bot.username, pressing(31, 7, `clear:${ask.id}`))).toEqual(
        Option.some({ kind: "acknowledge", id: "press-31" }),
      );
      expect(yield* step).toBe("deleting");
    }),
    [
      {
        id: "files",
        match: { hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "settings__connect",
            arguments: { service: "files", message: "Connect files?" },
          },
        ],
      },
      { id: "answer", match: { hasToolResult: true }, reply: [{ type: "text", text: "Yes." }] },
    ],
  ),
);

it.live(
  "fetches the files Lumkin couldn't get earlier when the model asks, and says why for the rest",
  () =>
    Effect.gen(function* () {
      const files: Record<string, Hosted> = {
        ...hosted,
        late: { path: "documents/file_6.pdf", bytes: bytes("%PDF-1.4 late"), stalls: true },
        said: { path: "video_notes/file_7.mp4", bytes: bytes("said"), stalls: true },
      };
      const api = yield* startTelegramApi(Redacted.value(bot.token), files);

      yield* serving(
        (url) =>
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
            yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));

            for (const update of [
              message(21, {
                document: { file_id: "late", file_name: "late.pdf", mime_type: "application/pdf" },
              }),
              message(22, { document: { file_id: "gone", file_name: "old.zip" } }),
              message(23, { document: { file_id: "slow", file_name: "big.bin" } }),
              message(25, { video_note: { file_id: "said", duration: 6, length: 384 } }),
              message(24, { text: "Did those come through?" }),
            ]) {
              yield* answer(bot.username, update);
            }
            yield* givingUpOnStalls(
              api,
              soon(
                Effect.filterOrFail(calls(url), (made) =>
                  JSON.stringify(made).includes("Did those come through?"),
                ),
              ).pipe(TestClock.withLive),
            );

            files.late = { path: "documents/file_6.pdf", bytes: bytes("%PDF-1.4 late") };
            files.said = { path: "video_notes/file_7.mp4", bytes: bytes("said") };
            const inputs = yield* sql<{ readonly seq: number; readonly threadId: string }>`
            select seq, thread_id as threadId from events where type = 'input' order by seq
          `;
            const [late, gone, slow, said, text] = inputs;
            const threadId = late?.threadId ?? "";
            const fetch = (ids: ReadonlyArray<number>, at = threadId) =>
              Effect.flatMap(Environments, (environments) =>
                environments
                  .forThread(at)
                  .pipe(
                    Effect.flatMap((environment) =>
                      fetchFiles
                        .run(
                          { from_messages: [ids[0] ?? 0, ...ids.slice(1)] },
                          { threadId: at, callId: "call" },
                        )
                        .pipe(Effect.provideService(Environment, environment)),
                    ),
                  ),
              );

            expect(yield* fetch([late?.seq ?? 0, gone?.seq ?? 0, text?.seq ?? 0, 999])).toEqual([
              { type: "text", text: `Message ${late?.seq}:` },
              {
                type: "file",
                hash: sha256("%PDF-1.4 late"),
                mediaType: "application/pdf",
                size: bytes("%PDF-1.4 late").length,
                name: "late.pdf",
                origin: { source: "telegram", ref: { chat: 7, message: 21, file: "late" } },
              },
              { type: "text", text: `Message ${gone?.seq}:` },
              {
                type: "text",
                text: 'Telegram can\'t give Lumkin "old.zip". Ask the owner to send it another way.',
              },
              {
                type: "text",
                text: `Message ${text?.seq}: nothing to fetch. Its files are already here.`,
              },
              { type: "text", text: "Message 999: there's no such message in this thread." },
            ]);
            expect(yield* fetch([said?.seq ?? 0])).toEqual([
              { type: "text", text: `Message ${said?.seq}:` },
              {
                type: "file",
                hash: sha256("said"),
                mediaType: "video/mp4",
                size: 4,
                seconds: 6,
                dimensions: { width: 384, height: 384 },
                recorded: true,
                transcript: { missing: "not-connected" },
                origin: { source: "telegram", ref: { chat: 7, message: 25, file: "said" } },
              },
              { type: "text", text: `It's at attachments/${sha256("said").slice(0, 8)}/file.` },
            ]);
            expect(yield* Effect.flip(fetch([late?.seq ?? 0], yield* startThread()))).toMatchObject(
              {
                _tag: "ToolFailed",
                message: `Message ${late?.seq}: there's no such message in this thread.`,
              },
            );
            expect(yield* Effect.flip(fetch([gone?.seq ?? 0]))).toMatchObject({
              _tag: "ToolFailed",
              message: `Message ${gone?.seq}:\nTelegram can't give Lumkin "old.zip". Ask the owner to send it another way.`,
            });
            expect(
              yield* Effect.flip(givingUpOnStalls(api, fetch([slow?.seq ?? 0]))),
            ).toMatchObject({
              _tag: "ToolFailed",
              message: `Message ${slow?.seq}:\nCouldn't get "big.bin": Telegram didn't answer. Try again later.`,
            });
            expect(yield* storedText(sha256("%PDF-1.4 late"))).toBe("%PDF-1.4 late");
          }),
        [{ id: "reply", reply: [{ type: "text", text: "Got it." }] }],
        api.url,
      );
    }).pipe(Effect.provide(TestClock.layer()), Effect.scoped),
);

const Keyboard = Schema.Struct({
  text: Schema.String,
  reply_markup: Schema.Struct({
    inline_keyboard: Schema.Array(
      Schema.Array(Schema.Struct({ text: Schema.String, callback_data: Schema.String })),
    ),
  }),
});

const remindGroup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { threadId } = yield* threadFor("telegram", "-100", "shared");

  yield* sql`insert into automations ${sql.insert({
    id: randomUUID(),
    thread_id: threadId,
    name: "Bins reminder",
    instructions: "Remind us about the bins.",
    trigger: JSON.stringify({ kind: "time", start: 1 }),
    enabled_at: 0,
    created_at: 0,
    changed_at: 0,
  })}`;
  yield* runDue();
});

const failInGroup = (refusesReplies: boolean, reminds = false) =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(
      Redacted.value(bot.token),
      bot.username,
      ({ body }) => refusesReplies && "reply_parameters" in body,
    );
    const sent = () => api.asked.filter(({ method }) => method === "sendMessage");
    const untilSent = (count: number) => until(() => sent().length >= count);
    const group = { id: -100, type: "group", title: "Dinner club" };
    const handle = `@${bot.username}`;

    return yield* serving(
      Effect.gen(function* () {
        yield* post("/connections/telegram", { token: "123:fake" });
        api.receive(message(1, { text: `/start ${codeOf((yield* pairing).link)}` }, { chat: 7 }));
        yield* untilSent(1);
        api.receive(
          update({
            update_id: 1100,
            my_chat_member: {
              chat: group,
              from: { id: 7 },
              old_chat_member: { status: "left" },
              new_chat_member: { status: "member" },
            },
          }),
        );
        api.receive(
          message(
            120,
            {
              chat: group,
              from: { id: 9, is_bot: false, first_name: "Ana" },
              text: `${handle} where should we eat?`,
              entities: [{ type: "mention", offset: 0, length: handle.length }],
            },
            { chat: -100, type: "group" },
          ),
        );
        yield* untilSent(refusesReplies ? 5 : 3);

        if (reminds) {
          yield* remindGroup;
          yield* untilSent(5);
        }
        const sql = yield* SqlClient.SqlClient;
        const [{ notes } = { notes: 0 }] = yield* sql<{ readonly notes: number }>`
          select count(*) as notes from events
          join external_threads on external_threads.thread_id = events.thread_id
          where external_id = '7' and data ->> '$.drawnAs.kind' = 'group-failure'
        `;
        expect(notes).toBe(reminds ? 2 : 1);

        return sent()
          .slice(1)
          .map(({ body }) => body);
      }),
      [{ id: "signed-out", error: { status: 401, message: "Who?" } }],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped);

const answering = (id: number) => ({
  reply_parameters: { message_id: id, allow_sending_without_reply: true },
});

const couldntAnswer = drawn(-100, groupFailedNotice(en, null));

const reconnect = {
  text: "⚠️ Lumkin couldn't reply in “Dinner club”. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.",
  parse_mode: "HTML",
  reply_markup: { inline_keyboard: [[{ text: "Reconnect", url: expect.any(String) }]] },
};

it.live(
  "tells a group only that it couldn't answer, and the owner why, in reply to what was asked",
  () =>
    Effect.gen(function* () {
      expect(yield* failInGroup(false)).toEqual([
        { ...couldntAnswer, ...answering(120) },
        { chat_id: 7, ...reconnect, reply_parameters: { chat_id: -100, message_id: 120 } },
      ]);
    }),
);

it.live("tells a group only that its reminder didn't finish, and the owner why", () =>
  Effect.gen(function* () {
    expect((yield* failInGroup(false, true)).slice(2)).toEqual([
      { chat_id: -100, text: "⚠️ Bins reminder didn't finish.", parse_mode: "HTML" },
      {
        chat_id: 7,
        ...reconnect,
        text: "⚠️ Bins reminder didn't finish in “Dinner club”. OpenAI didn't accept Lumkin's connection. Reconnect on Lumkin's page.",
      },
    ]);
  }),
);

it.live("tells both without the reply when Telegram won't link the group's message", () =>
  Effect.gen(function* () {
    expect(yield* failInGroup(true)).toEqual([
      { ...couldntAnswer, ...answering(120) },
      couldntAnswer,
      { chat_id: 7, ...reconnect, reply_parameters: { chat_id: -100, message_id: 120 } },
      { chat_id: 7, ...reconnect },
    ]);
  }),
);

it.live("sends every card a turn opens, each once", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(Redacted.value(bot.token), bot.username);
    const sent = () => api.asked.filter((each) => each.method === "sendMessage");
    const cards = () => sent().filter(({ body }) => "reply_markup" in body);

    yield* serving(
      Effect.gen(function* () {
        yield* post("/connections/telegram", { token: "123:fake" });
        api.receive(message(1, { text: `/start ${codeOf((yield* pairing).link)}` }));
        yield* until(() => sent().length === 1);

        api.receive(message(2, { text: "Any news, and anything in my mail?" }));
        yield* until(() => sent().length === 4);
        yield* Effect.sleep(Duration.millis(200));

        expect(sent().map(({ body }) => body["text"])).toEqual([
          en.channelPaired,
          "Connect google?",
          "Connect model?",
          "I need two things for that.",
        ]);
        expect(cards()).toHaveLength(2);
      }),
      [
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__connect",
              arguments: { service: "google", message: "Connect google?" },
            },
            {
              type: "tool_call",
              name: "settings__connect",
              arguments: { service: "model", message: "Connect model?" },
            },
          ],
        },
        { id: "reply", reply: [{ type: "text", text: "I need two things for that." }] },
      ],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

it.live("says its own words on Telegram in the owner's language", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(Redacted.value(bot.token), bot.username);
    const texts = () =>
      api.asked.filter(({ method }) => method === "sendMessage").map(({ body }) => body["text"]);
    const untilSent = (count: number) => until(() => texts().length === count);

    yield* serving(
      Effect.gen(function* () {
        yield* updateSetting("locale.language", "zh-Hans");
        yield* post("/connections/telegram", { token: "123:fake" });
        api.receive(message(1, { text: `/start ${codeOf((yield* pairing).link)}` }));
        yield* untilSent(1);

        api.receive(message(2, { text: "Anything in my mail?" }));
        yield* untilSent(3);

        expect(texts()).toEqual([
          zhHans.channelPaired,
          "Connect google?",
          "Once Google is connected.",
        ]);
      }),
      [
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__connect",
              arguments: { service: "google", message: "Connect google?" },
            },
          ],
        },
        { id: "reply", reply: [{ type: "text", text: "Once Google is connected." }] },
      ],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

it.live("says how to turn off Group Privacy when Telegram won't let Lumkin", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(
      Redacted.value(bot.token),
      bot.username,
      ({ method }) => method === "setMySettings",
    );
    const connect = Effect.flatMap(
      post("/connections/telegram", { token: "123:fake" }),
      (response) => response.json,
    );

    yield* serving(
      Effect.gen(function* () {
        expect(yield* connect).toEqual({
          username: bot.username,
          paired: false,
          groupPrivacy: true,
        });
        expect(yield* status).toEqual({
          bot: "lumkin_home_bot",
          paired: false,
          largeFiles: false,
          groupPrivacy: true,
        });

        api.receive(message(1, { text: `/start ${codeOf((yield* pairing).link)}` }));
        yield* soon(
          status.pipe(Effect.filterOrFail((now) => Predicate.isObject(now) && now.paired === true)),
        );
        yield* post("/threads/main/messages", {
          content: [{ type: "text", text: "Replace my bot" }],
        });
        yield* soon(
          Effect.filterOrFail(read, ({ asks }) => asks.some(({ kind }) => kind === "telegram")),
        );
        expect(yield* connect).toEqual({
          username: bot.username,
          paired: true,
          groupPrivacy: true,
        });

        const events = yield* Effect.flatMap(mainThread(), readEvents);
        expect(events.find(({ type }) => type === "answered")?.data).toMatchObject({
          result: connectedResult("lumkin_home_bot", true),
        });
      }),
      [
        {
          id: "replace",
          match: { textContains: "Replace my bot", hasToolResult: false },
          reply: [
            {
              type: "tool_call",
              name: "settings__connect",
              arguments: { service: "telegram", message: "Connect telegram?" },
            },
          ],
        },
        { id: "reply", reply: [{ type: "text", text: "Ok." }] },
      ],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

it.live("disconnects from its own button, then comes back without what it missed", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(Redacted.value(bot.token), bot.username);
    const told = (method: string) => api.asked.filter((each) => each.method === method);
    const texts = () => told("sendMessage").map(({ body }) => body["text"]);
    const pairUp = (id: number) =>
      Effect.gen(function* () {
        const paired = yield* post("/connections/telegram", { token: "123:fake" });
        expect(yield* paired.json).toEqual({
          username: bot.username,
          paired: false,
          groupPrivacy: false,
        });

        const before = texts().filter((text) => text === en.channelPaired).length;
        api.receive(message(id, { text: `/start ${codeOf((yield* pairing).link)}` }));
        yield* until(() => texts().filter((text) => text === en.channelPaired).length > before);
      });

    yield* serving(
      Effect.gen(function* () {
        const telegram = yield* Telegram;
        const sql = yield* SqlClient.SqlClient;
        const eventsOf = Effect.gen(function* () {
          const [linked] = yield* sql<{ readonly threadId: string }>`
            select thread_id as threadId from external_threads where external_id = '7'
          `;
          return yield* readEvents(linked?.threadId ?? "");
        });

        yield* pairUp(1);
        expect(told("deleteWebhook")).toEqual([
          { method: "deleteWebhook", body: { drop_pending_updates: true } },
        ]);

        expect(told("setMySettings")).toEqual([
          { method: "setMySettings", body: { can_read_all_group_messages: true } },
        ]);

        api.receive(message(2, { text: "Disconnect Telegram" }));
        yield* until(() => texts().length === 3);
        const card = yield* Schema.decodeUnknownEffect(Keyboard)(
          told("sendMessage").find(({ body }) => "reply_markup" in body)?.body,
        );
        const button = card.reply_markup.inline_keyboard[0]?.[1];

        expect(card.text).toMatch(/^Disconnect @lumkin_home_bot\?\n\nThis chat goes quiet/);
        expect(button?.text).toBe("Disconnect");

        api.receive(pressing(1003, 7, button?.callback_data ?? ""));
        const finished = yield* soon(
          eventsOf.pipe(
            Effect.filterOrFail(
              (events) =>
                events.at(-1)?.type === "turn-finished" &&
                events.some(({ type }) => type === "answered"),
            ),
          ),
        );
        yield* until(() => !api.isPolled() && told("answerCallbackQuery").length === 1);

        expect(yield* telegram.bot).toEqual(Option.none());
        expect(told("editMessageText")).toEqual([
          {
            method: "editMessageText",
            body: expect.objectContaining({ text: `${card.text}\n\nDisconnected.` }),
          },
        ]);
        expect(finished.find(({ type }) => type === "answered")?.data).toMatchObject({
          answer: "connected",
          result: disconnectedResult("lumkin_home_bot"),
        });
        expect(texts()).toHaveLength(3);

        api.receive(message(4, { text: "Are you there?" }));
        yield* Effect.sleep(Duration.millis(200));
        expect(texts()).toHaveLength(3);

        yield* pairUp(5);
        expect(told("setMySettings")).toHaveLength(1);
        api.receive(message(6, { text: "Hello again" }));
        yield* until(() => texts().length === 5);

        expect(texts().slice(3)).toEqual([en.channelPaired, "Hello."]);
        expect(JSON.stringify(yield* eventsOf)).not.toContain("Are you there?");
      }),
      [
        {
          id: "again",
          match: { textContains: "Hello again" },
          reply: [{ type: "text", text: "Hello." }],
        },
        {
          id: "disconnect",
          match: { hasToolResult: false },
          reply: [
            { type: "tool_call", name: "settings__disconnect", arguments: { service: "telegram" } },
          ],
        },
        { id: "gone", reply: [{ type: "text", text: "Telegram is off now." }] },
      ],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

const chatting = Effect.fnUntraced(function* (
  api: Effect.Success<ReturnType<typeof startTelegramBot>>,
  until: (done: () => boolean) => Effect.Effect<void, unknown>,
) {
  const sent = () =>
    api.asked.filter(({ method }) => method === "sendMessage").map(({ body }) => body["text"]);
  yield* post("/connections/telegram", { token: "123:fake" });
  const before = sent().length;
  const { link } = yield* pairing;
  api.receive(message(1, { text: `/start ${codeOf(link)}` }));
  yield* until(() => sent().length > before);
  return sent;
});

const twoReplies = [
  {
    id: "odd",
    match: { textContains: "First" },
    times: 1,
    reply: [{ type: "text", text: "Odd." }],
  },
  { id: "even", match: {}, reply: [{ type: "text", text: "Even." }] },
];

it.live("goes on with the next reply when Telegram refuses one", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(
      "123:fake",
      bot.username,
      ({ method, body }) => method === "sendMessage" && String(body["text"]).includes("Odd"),
    );

    yield* serving(
      Effect.gen(function* () {
        const sent = yield* chatting(api, until);
        api.receive(message(2, { text: "First" }));
        yield* until(() => sent().includes("Odd."));
        yield* until(() => sent().some((text) => String(text).startsWith("⚠️")));
        api.receive(message(3, { text: "Second" }));
        yield* until(() => sent().includes("Even."));
        yield* Effect.sleep(Duration.millis(300));
        expect(sent().filter((text) => text === "Even.")).toHaveLength(1);
      }),
      twoReplies,
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

const longParagraph = "More. ".repeat(350).trim();

const tableThenWords = [
  {
    id: "table",
    times: 1,
    match: {},
    reply: [
      {
        type: "text",
        text: `Here you go.\n\n| | Cash |\n| --- | --- |\n| Today | S$5 |\n\n${longParagraph}\n\n${longParagraph}`,
      },
    ],
  },
  { id: "words", match: {}, reply: [{ type: "text", text: "Just words." }] },
];

const sendingTable = (refuses: boolean) =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(
      "123:fake",
      bot.username,
      ({ method }) => refuses && method === "sendRichMessage",
    );

    return yield* serving(
      Effect.gen(function* () {
        const sent = yield* chatting(api, until);
        const before = sent().length;
        api.receive(message(2, { text: "First" }));
        yield* until(() => api.asked.some(({ method }) => method === "sendRichMessage"));
        yield* until(() => sent().length === before + (refuses ? 2 : 0));
        api.receive(message(3, { text: "Second" }));
        yield* until(() => sent().includes("Just words."));
        yield* Effect.sleep(Duration.millis(300));

        return {
          rich: api.asked.filter(({ method }) => method === "sendRichMessage"),
          sent: sent().slice(before).map(String),
        };
      }),
      tableThenWords,
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped);

it.live("sends a reply with a table whole, as one rich message", () =>
  Effect.gen(function* () {
    const { rich, sent } = yield* sendingTable(false);

    expect(rich).toEqual([
      {
        method: "sendRichMessage",
        body: {
          chat_id: 7,
          rich_message: {
            html: expect.stringMatching(
              /^<p>Here you go\.<\/p><table .+<td align="left">S\$5<\/td>.+<\/table><p>More\. .+<\/p>$/,
            ),
          },
        },
      },
    ]);
    expect(sent).toEqual(["Just words."]);
  }),
);

it.live("sends labelled rows, and all the words around them, when Telegram refuses a table", () =>
  Effect.gen(function* () {
    const { rich, sent } = yield* sendingTable(true);

    expect(rich).toHaveLength(1);
    expect(sent).toEqual([
      `Here you go.\n\n<b>Today</b>\nCash: S$5\n\n${longParagraph}`,
      longParagraph,
      "Just words.",
    ]);
  }),
);

it.live("sends a table without a sound when there's more to come, also as labelled rows", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot(
      "123:fake",
      bot.username,
      ({ method }) => method === "sendRichMessage",
    );

    yield* serving(
      Effect.gen(function* () {
        const sent = yield* chatting(api, until);
        api.receive(message(2, { text: "First" }));
        yield* until(() => sent().includes("Done."));

        const quiet = api.asked
          .filter(({ body }) => body["disable_notification"] === true)
          .map(({ method, body }) => [method, body["text"]]);

        expect(quiet).toEqual([
          ["sendRichMessage", undefined],
          ["sendMessage", "<b>Today</b>\nCash: S$5"],
        ]);
      }),
      [
        {
          id: "before",
          match: { hasToolResult: false },
          reply: [
            { type: "text", text: "| | Cash |\n| --- | --- |\n| Today | S$5 |" },
            { type: "tool_call", name: "missing", arguments: {} },
          ],
        },
        { id: "after", match: { hasToolResult: true }, reply: [{ type: "text", text: "Done." }] },
      ],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

it.live("sends each reply once from another bot, whose numbers start again", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot("123:fake", bot.username);

    yield* serving(
      Effect.gen(function* () {
        const sent = yield* chatting(api, until);
        api.receive(message(2, { text: "First" }));
        yield* until(() => sent().includes("Odd."));

        api.becomes("lumkin_new_bot");
        yield* chatting(api, until);
        api.receive(message(9, { text: "Second" }));
        yield* until(() => sent().includes("Even."));
        yield* Effect.sleep(Duration.millis(300));
        expect(sent().filter((text) => text === "Even.")).toHaveLength(1);
      }),
      twoReplies,
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

it.live("knows a group's name from when it's added, and its new one once it's renamed", () =>
  serving(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const name = Effect.map(
        sql<{
          readonly name: string;
        }>`select name from external_threads where external_id = '-100'`,
        ([group]) => group?.name,
      );
      yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
      yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));

      yield* answer(
        bot.username,
        update({
          update_id: 2,
          my_chat_member: {
            chat: { id: -100, type: "group", title: "Dinner club" },
            from: { id: 7 },
            old_chat_member: { status: "left" },
            new_chat_member: { status: "member" },
          },
        }),
      );
      expect(yield* name).toBe("Dinner club");

      yield* answer(
        bot.username,
        message(4, { text: "Hi" }, { chat: -100, type: "group", title: "Lunch club" }),
      );
      expect(yield* name).toBe("Lunch club");
    }),
    [],
  ),
);

it.live("takes a stop once, also when Telegram sends it again", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
        yield* answer(bot.username, message(10, { text: "Plan a trip" }));
        yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length === 1));

        const stop = message(11, { text: "Stop." });
        yield* answer(bot.username, stop);
        yield* answer(bot.username, stop);

        expect(yield* inputsOf(yield* threadOf("7"))).toEqual([
          [{ type: "text", text: "Plan a trip" }],
        ]);
      }),
    slowly,
  ),
);

const inGroup = { chat: -100, type: "group" };
const mei = { from: { id: 8, is_bot: false, first_name: "Mei" } };
const tagging = (id: number, text: string, fields: Record<string, unknown> = {}) =>
  message(
    id,
    {
      ...fields,
      text: `@${bot.username} ${text}`,
      entities: [{ type: "mention", offset: 0, length: bot.username.length + 1 }],
    },
    inGroup,
  );
const newest = "# The newest messages\n\n";
const deciding = (id: string, text: string, answer: "yes" | "no", ttftMs = 0) => ({
  id,
  match: { textContains: `${newest}${text}` },
  reply: [{ type: "object", value: { answer } }],
  timing: { ttftMs },
});
const decisionsIn = (url: string) =>
  Effect.map(calls(url), (all) =>
    all.flatMap(({ messages }) => {
      const text: unknown = messages.at(-1)?.parts?.[0]?.text;

      return typeof text === "string" && text.includes(newest) ? [text] : [];
    }),
  );
const textsOf = (threadId: string) =>
  Effect.map(inputsOf(threadId), (inputs) => inputs.map(([part]) => part?.text));

const inFamily = Effect.gen(function* () {
  yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
  yield* answer(bot.username, start(`/start ${codeOf((yield* pairing).link)}`));
  yield* answer(bot.username, added(7));
  const { id, threadId } = yield* Effect.flatMap(findThread("telegram", "-100"), Effect.fromOption);

  return { id, threadId };
});

it.live(
  "answers what's meant for it without a tag once someone in the group turns ambient mode on",
  () =>
    serving(
      (url) =>
        Effect.gen(function* () {
          const { threadId } = yield* inFamily;
          const say = (update: Update) => answer(bot.username, update);
          const answered = (count: number) =>
            soon(
              Effect.filterOrFail(
                readEvents(threadId),
                (events) => events.filter(({ type }) => type === "turn-finished").length === count,
              ),
            );

          yield* say(message(20, { text: "What's on Friday?" }, inGroup));
          yield* say(tagging(21, "answer without a tag from now on", mei));
          const events = yield* answered(1);
          expect(events.find(({ type }) => type === "tool-finished")?.data).toMatchObject({
            content: [{ type: "text", text: "group.ambient_mode is now true in this group." }],
          });
          expect(yield* decisionsIn(url)).toEqual([]);

          yield* say(message(22, { text: "And Sunday?" }, inGroup));
          yield* answered(2);
          expect(yield* decisionsIn(url)).toEqual([
            `# The latest messages, oldest first

{"from":"Thomas","text":"What's on Friday?"}
{"from":"Mei","text":"@${bot.username} answer without a tag from now on"}

${newest}{"from":"Thomas","text":"And Sunday?"}`,
          ]);

          yield* say(
            message(
              23,
              {
                ...mei,
                text: "Did you feed the cat?",
                reply_to_message: {
                  message_id: 22,
                  from: { id: 7, is_bot: false, first_name: "Thomas" },
                  text: "And Sunday?",
                },
              },
              inGroup,
            ),
          );
          yield* soon(Effect.filterOrFail(decisionsIn(url), (decisions) => decisions.length === 2));
          yield* say(message(24, { ...mei, new_chat_title: "Home" }, inGroup));
          yield* say(tagging(25, "remind us at 6"));
          yield* answered(3);

          expect(yield* textsOf(threadId)).toEqual([
            "What's on Friday?",
            `@${bot.username} answer without a tag from now on`,
            "And Sunday?",
            "Did you feed the cat?",
            "[sent a message Lumkin can't read yet]",
            `@${bot.username} remind us at 6`,
          ]);
          expect(yield* decisionsIn(url)).toHaveLength(2);
        }),
      [
        {
          id: "turn on",
          match: { textContains: "answer without a tag", hasToolResult: false },
          times: 1,
          reply: [
            {
              type: "tool_call",
              name: "settings__update",
              arguments: { key: "group.ambient_mode", value: true },
            },
          ],
        },
        deciding("sunday", '{"from":"Thomas","text":"And Sunday?"}', "yes"),
        deciding(
          "cat",
          '{"from":"Mei","replying_to":"Thomas","text":"Did you feed the cat?"}',
          "no",
        ),
        { id: "answer", reply: [{ type: "text", text: "Done." }] },
      ],
    ),
);

it.live("decides on messages sent in a row together, and passes each on once", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        const { id, threadId } = yield* inFamily;
        const say = (update: Update) => answer(bot.username, update);
        yield* updateGroupSetting(id, "group.ambient_mode", true);

        yield* say(message(20, { text: "hey" }, inGroup));
        yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length === 1));
        yield* say(message(21, { text: "what's on" }, inGroup));
        yield* say(message(22, { text: "this Friday" }, inGroup));
        yield* say(message(23, { ...mei, text: "ooh" }, inGroup));
        yield* soon(
          Effect.filterOrFail(textsOf(threadId), (said) => said.at(-1) === "this Friday"),
        );
        yield* soon(Effect.filterOrFail(decisionsIn(url), (all) => all.length === 3));

        yield* say(message(24, { text: "slow one" }, inGroup));
        yield* soon(Effect.filterOrFail(decisionsIn(url), (all) => all.length === 4));
        yield* say(tagging(25, "and Saturday"));
        yield* Effect.sleep(Duration.millis(700));

        expect(yield* textsOf(threadId)).toEqual([
          "hey",
          "what's on",
          "this Friday",
          "ooh",
          "slow one",
          `@${bot.username} and Saturday`,
        ]);
        expect((yield* decisionsIn(url)).map((text) => text.split(newest)[1])).toEqual([
          '{"from":"Thomas","text":"hey"}',
          '{"from":"Thomas","text":"hey"}\n{"from":"Thomas","text":"what\'s on"}\n{"from":"Thomas","text":"this Friday"}',
          '{"from":"Mei","text":"ooh"}',
          '{"from":"Thomas","text":"slow one"}',
        ]);
      }),
    [
      deciding("row", '{"from":"Thomas","text":"hey"}\n', "yes"),
      deciding("hey", '{"from":"Thomas","text":"hey"}', "no", 300),
      deciding("ooh", '{"from":"Mei","text":"ooh"}', "no"),
      deciding("slow", '{"from":"Thomas","text":"slow one"}', "yes", 400),
      { id: "answer", reply: [{ type: "text", text: "Dinner." }] },
    ],
  ),
);

it.live("stays quiet when it can't tell, and still answers a tag", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        const { id, threadId } = yield* inFamily;
        yield* updateGroupSetting(id, "group.ambient_mode", true);

        yield* answer(bot.username, message(20, { text: "What's on?" }, inGroup));
        yield* soon(Effect.filterOrFail(decisionsIn(url), (all) => all.length >= 2));
        yield* answer(bot.username, tagging(21, "hello"));
        yield* lastTurn(threadId);

        expect(yield* textsOf(threadId)).toEqual(["What's on?", `@${bot.username} hello`]);
      }),
    [
      { id: "unclear", match: { textContains: newest }, reply: [{ type: "text", text: "Maybe" }] },
      { id: "answer", reply: [{ type: "text", text: "Hi." }] },
    ],
  ),
);

it.live("takes stop without a tag in ambient mode, which an upgraded group keeps", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        const upgraded = { chat: -1001, type: "supergroup" };
        const { id } = yield* inFamily;
        yield* updateGroupSetting(id, "group.ambient_mode", true);
        yield* answer(bot.username, message(1, { migrate_from_chat_id: -100 }, upgraded));

        yield* answer(
          bot.username,
          message(
            2,
            {
              text: "Plan a trip",
              reply_to_message: {
                message_id: 1,
                from: { id: 123, is_bot: true, first_name: "Lumkin", username: bot.username },
                text: "Hi.",
              },
            },
            upgraded,
          ),
        );
        yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length === 1));

        expect(yield* answer(bot.username, message(3, { ...mei, text: "stop" }, upgraded))).toEqual(
          Option.some({ kind: "reply", externalId: "-1001", text: en.threadStopped }),
        );
      }),
    slowly,
  ),
);

const repliesShown = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) =>
    buildPrompt(events).content.flatMap((message) =>
      message.role === "user"
        ? message.content.flatMap((part, index, parts) => {
            const [, replyingTo] =
              part.type === "text" ? (/ replying_to="([^"]*)"/.exec(part.text) ?? []) : [];
            const next = parts[index + 1];

            return replyingTo === undefined || part.type !== "text"
              ? []
              : [
                  {
                    replyingTo,
                    shown: [part, ...(part.text.endsWith("</message>") ? [] : [next])]
                      .map((each) => (each?.type === "text" ? each.text : ""))
                      .join("\n")
                      .split("\n")
                      .slice(1, -1)
                      .join("\n"),
                  },
                ];
          })
        : [],
    ),
  );

const idsOfInputs = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) =>
    events.flatMap(({ type, seq }) => (type === "input" ? [seq] : [])),
  );

it.live("tells the model which of its replies the owner means, and the part they chose", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot("123:fake", bot.username);

    yield* serving(
      Effect.gen(function* () {
        const sent = yield* chatting(api, until);
        const lumkin = {
          from: { id: 123, is_bot: true, first_name: "Lumkin", username: bot.username },
        };

        api.receive(message(2, { text: "First" }));
        yield* until(() => api.asked.some(({ method }) => method === "sendRichMessage"));
        const threadId = yield* threadOf("7");
        const table = yield* soon(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            sql<{ readonly id: string }>`
              select external_id as id from external_messages
              where direction = 'out' order by seq desc limit 1
            `.pipe(
              Effect.map(([row]) => Number(row?.id)),
              Effect.filterOrFail((id) => id > 100),
            ),
          ),
        );
        const toTable = { message_id: table, ...lumkin, rich_message: { blocks: [] } };

        api.receive(message(3, { text: "Is that right?", reply_to_message: toTable }));
        yield* until(() => sent().filter((text) => text === "Just words.").length === 1);
        api.receive(
          message(4, {
            text: "Even this?",
            reply_to_message: toTable,
            quote: { text: "", position: 0, rich_texts: ["Cash", { type: "bold", text: " S$5" }] },
          }),
        );
        yield* until(() => sent().filter((text) => text === "Just words.").length === 2);

        const [first] = yield* idsOfInputs(threadId);
        const replies = yield* repliesShown(threadId);

        expect(replies.map(({ replyingTo }) => replyingTo)).toEqual([
          `your reply to message ${first}`,
          `your reply to message ${first}`,
        ]);
        expect(replies[0]?.shown).toMatch(
          /^<replied_to>\nHere you go\.[^]+…\n<\/replied_to>\nIs that right\?$/,
        );
        expect(replies[1]?.shown).toBe("<quoted>\nCash S$5\n</quoted>\nEven this?");
      }),
      tableThenWords,
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

it.live("tells the model whose message in a group someone replies to, also one it never got", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        const { threadId } = yield* inFamily;
        const say = (update: Update) => answer(bot.username, update);
        const lumkin = {
          from: { id: 123, is_bot: true, first_name: "Lumkin", username: bot.username },
        };
        const dinner = { ...mei, text: "Dinner at seven, at the usual place." };

        yield* say(message(20, dinner, inGroup));
        yield* say(message(21, { text: "Ok" }, inGroup));
        yield* say(
          tagging(22, "can we do eight?", {
            reply_to_message: { message_id: 20, ...dinner },
            quote: { text: "at seven", position: 7, is_manual: true },
          }),
        );
        yield* say(
          tagging(23, "and this?", {
            reply_to_message: { message_id: 5, ...lumkin, text: "Hello, everyone." },
          }),
        );
        yield* say(
          tagging(24, "is this true?", {
            external_reply: { origin: { type: "user", sender_user: { id: 9, first_name: "Dan" } } },
            quote: { text: "The road is closed.", position: 0 },
          }),
        );
        yield* soon(Effect.filterOrFail(idsOfInputs(threadId), (ids) => ids.length === 5));
        yield* soon(Effect.filterOrFail(calls(url), (asked) => asked.length > 0));

        const [seven] = yield* idsOfInputs(threadId);

        expect(yield* repliesShown(threadId)).toEqual([
          {
            replyingTo: `message ${seven}`,
            shown: `<quoted>\nat seven\n</quoted>\n@${bot.username} can we do eight?`,
          },
          {
            replyingTo: "something you said",
            shown: `<replied_to>\nHello, everyone.\n</replied_to>\n@${bot.username} and this?`,
          },
          {
            replyingTo: "a message from Dan",
            shown: `<quoted>\nThe road is closed.\n</quoted>\n@${bot.username} is this true?`,
          },
        ]);
      }),
    [{ id: "answer", reply: [{ type: "text", text: "Noted." }] }],
  ),
);

const edit = (...[id, fields, where]: Parameters<typeof message>): Update => {
  const { message: seen } = message(id, fields, where);

  return {
    update_id: 2000 + id,
    ...(seen === undefined ? {} : { edited_message: seen }),
    raw: {
      update_id: 2000 + id,
      edited_message: {
        message_id: id,
        date: 1797500000,
        edit_date: 1797500600,
        chat: seen?.chat,
        from: { id: seen?.from?.id, is_bot: false, first_name: "Thomas" },
        ...fields,
      },
    },
  };
};

const wordsOf = (threadId: string) =>
  Effect.map(inputsOf(threadId), (inputs) =>
    inputs.map((content: ReadonlyArray<{ readonly text?: string; readonly name?: string }>) =>
      content.map(({ text, name }) => text ?? name).join(" "),
    ),
  );

const noting = [{ id: "answer", reply: [{ type: "text", text: "Noted." }] }];

it.live("keeps an edit to a message it has answered until the owner writes again", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        const say = (update: Update) => answer(bot.username, update);
        yield* Effect.flatMap(Telegram, ({ connect }) => connect(bot));
        yield* say(start(`/start ${codeOf((yield* pairing).link)}`));
        yield* say(message(10, { text: "Dinner at 7pm" }));
        const threadId = yield* threadOf("7");
        yield* lastTurn(threadId);

        yield* say(edit(10, { text: "Dinner at 8pm" }));
        yield* say(edit(10, { text: "Dinner at 9pm" }));
        yield* say(edit(9, { text: "Never got this one" }));
        expect(yield* wordsOf(threadId)).toEqual(["Dinner at 7pm"]);
        expect(yield* calls(url)).toHaveLength(1);

        yield* say(message(11, { text: "Book it" }));
        yield* say(message(11, { text: "Book it" }));
        yield* say(message(12, { text: "Thanks" }));
        const told = ["Dinner at 7pm", "Dinner at 9pm", "Book it", "Thanks"];
        expect(yield* wordsOf(threadId)).toEqual(told);

        yield* soon(Effect.filterOrFail(idsOfInputs(threadId), (ids) => ids.length === 4));
        yield* lastTurn(threadId);
        const [seven] = yield* idsOfInputs(threadId);
        const shown = JSON.stringify(buildPrompt(yield* readEvents(threadId)).content);

        expect(shown.match(/edit_of=/g)).toHaveLength(1);
        expect(shown).toContain(`edit_of=\\"message ${seven}\\">\\nDinner at 9pm`);

        yield* say(edit(12, { text: "Thanks", reply_markup: { inline_keyboard: [] } }));
        yield* say(message(13, { text: "Bye" }));
        expect(yield* wordsOf(threadId)).toEqual([...told, "Bye"]);
      }),
    noting,
  ),
);

it.live("tells Lumkin of an edit while it works, and changes what it hasn't read in place", () =>
  serving(
    (url) =>
      Effect.gen(function* () {
        const { threadId } = yield* inFamily;
        const say = (update: Update) => answer(bot.username, update);
        const tag = `@${bot.username}`;
        const entities = [{ type: "mention", offset: 0, length: tag.length }];
        const from = { ...inGroup, from: 8 };
        const milk = (text: string) => ({ ...mei, text: `${tag} ${text}`, entities });
        const plan = (caption: string) => ({
          ...mei,
          document: { file_id: "plan", file_name: "plan.pdf", file_size: 30 * 1024 * 1024 },
          caption: `${tag} ${caption}`,
          caption_entities: entities,
        });
        const read = (count: number) =>
          soon(Effect.filterOrFail(calls(url), (asked) => asked.length === count));

        yield* say(tagging(10, "Dinner at 7pm"));
        yield* read(1);
        yield* say(edit(10, { text: "Dinner at 8pm" }, inGroup));
        yield* read(2);
        expect(yield* wordsOf(threadId)).toEqual([`${tag} Dinner at 7pm`, "Dinner at 8pm"]);

        yield* say(message(11, milk("Bring milk"), from));
        yield* say(edit(11, milk("Bring oat milk"), from));
        yield* say(message(12, plan("The old plan"), from));
        yield* say(edit(12, plan("The plan"), from));
        expect(yield* wordsOf(threadId)).toEqual([
          `${tag} Dinner at 7pm`,
          "Dinner at 8pm",
          `${tag} Bring oat milk`,
          `${tag} The plan plan.pdf`,
        ]);
        expect(yield* calls(url)).toHaveLength(2);
      }),
    slowly,
  ),
);

it.live("answers in a group when an edit tags it, and hears later what others changed", () =>
  serving(
    Effect.gen(function* () {
      const { threadId } = yield* inFamily;
      const say = (update: Update) => answer(bot.username, update);
      const tag = `@${bot.username}`;
      const entities = [{ type: "mention", offset: 0, length: tag.length }];

      yield* say(message(20, { ...mei, text: "Dinner at seven" }, { ...inGroup, from: 8 }));
      yield* say(edit(20, { ...mei, text: "Dinner at six" }, { ...inGroup, from: 8 }));
      yield* say(message(21, { text: "when is dinner?" }, inGroup));
      expect(yield* wordsOf(threadId)).toEqual([]);

      yield* say(edit(21, { text: `${tag} when is dinner?`, entities }, inGroup));
      const asked = ["Dinner at six", `${tag} when is dinner?`];
      expect(yield* wordsOf(threadId)).toEqual(asked);
      yield* lastTurn(threadId);

      yield* say(edit(20, { ...mei, text: "Dinner at eight" }, { ...inGroup, from: 8 }));
      expect(yield* wordsOf(threadId)).toEqual(asked);

      yield* say(tagging(22, "and now?"));
      yield* soon(Effect.filterOrFail(idsOfInputs(threadId), (ids) => ids.length === 4));
      const [six] = yield* idsOfInputs(threadId);

      expect(JSON.stringify(buildPrompt(yield* readEvents(threadId)).content)).toMatch(
        new RegExp(`from=\\\\"Mei\\\\"[^>]* edit_of=\\\\"message ${six}\\\\">\\\\nDinner at eight`),
      );
    }),
    noting,
  ),
);

it.live("asks Telegram for edits, and takes them only from people it knows", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot("123:fake", bot.username);

    yield* serving(
      Effect.gen(function* () {
        const sent = yield* chatting(api, until);
        const noted = () => sent().filter((text) => text === "Noted.").length;
        api.receive(message(2, { text: "Dinner at 7pm" }));
        yield* until(() => noted() === 1);
        api.receive(edit(2, { text: "From a stranger" }, { from: 99, chat: 99 }));
        api.receive(edit(3, { text: "From a stranger" }, { from: 99, chat: 7 }));
        api.receive({ ...edit(2, { text: "Dinner at 8pm" }), update_id: 2100 });
        api.receive(message(1500, { text: "Book it" }));
        yield* until(() => noted() === 2);

        expect(yield* wordsOf(yield* threadOf("7"))).toEqual([
          "Dinner at 7pm",
          "Dinner at 8pm",
          "Book it",
        ]);
      }),
      noting,
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);

const sentInGroup = (
  test: (
    api: Effect.Success<ReturnType<typeof startTelegramBot>>,
    sent: () => ReadonlyArray<object>,
  ) => Effect.Effect<void, unknown, SqlClient.SqlClient>,
  rules: ReadonlyArray<unknown>,
  refuses?: Parameters<typeof startTelegramBot>[2],
) =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot("123:fake", bot.username, refuses);

    yield* serving(
      Effect.gen(function* () {
        yield* chatting(api, until);
        const { my_chat_member } = added(7);
        api.receive(
          update({ update_id: 1010, ...(my_chat_member === undefined ? {} : { my_chat_member }) }),
        );
        yield* test(api, () =>
          api.asked.flatMap(({ method, body }) =>
            /^send(?!ChatAction)/.test(method) && body["chat_id"] === -100 ? [body] : [],
          ),
        );
      }),
      rules,
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped);

it.live(
  "attaches each answer in a group to its question, and only the first part of a long one",
  () =>
    sentInGroup(
      (api, sent) =>
        Effect.gen(function* () {
          api.receive(message(20, { ...mei, text: "Hm" }, inGroup));
          api.receive(tagging(21, "tell us everything"));
          yield* until(() => sent().length === 2);
          api.receive(message(22, { ...mei, text: "Wow" }, inGroup));
          api.receive(tagging(23, "and the short version?", mei));
          yield* until(() => sent().length === 3);

          const [first, second, third] = sent();
          expect(first).toMatchObject({ text: expect.stringMatching(/^More\./), ...answering(21) });
          expect(second).toMatchObject({ text: expect.stringMatching(/^More\./) });
          expect(second).not.toHaveProperty("reply_parameters");
          expect(third).toMatchObject({ text: "Short.", ...answering(23) });
        }),
      [
        {
          id: "long",
          times: 1,
          reply: [{ type: "text", text: `${longParagraph}\n\n${longParagraph}` }],
        },
        { id: "short", reply: [{ type: "text", text: "Short." }] },
      ],
    ),
);

it.live("answers a group without attaching it when Telegram refuses that", () =>
  sentInGroup(
    (api, sent) =>
      Effect.gen(function* () {
        api.receive(tagging(21, "where to?"));
        yield* until(() => sent().length === 2);

        expect(sent()).toEqual([
          { chat_id: -100, text: "<b>Here</b>.", parse_mode: "HTML", ...answering(21) },
          { chat_id: -100, text: "Here." },
        ]);
      }),
    [{ id: "here", reply: [{ type: "text", text: "**Here**." }] }],
    ({ body }) => "reply_parameters" in body,
  ),
);

it.live("attaches a table in a group, also when it goes out as labelled rows", () =>
  Effect.forEach([false, true], (refused) =>
    sentInGroup(
      (api, sent) =>
        Effect.gen(function* () {
          api.receive(tagging(21, "how much cash?"));
          yield* until(() => sent().length === (refused ? 3 : 1));

          expect(sent().map((body) => "reply_parameters" in body)).toEqual(
            refused ? [true, true, false] : [true],
          );
          expect(sent()[0]).toMatchObject({ rich_message: {}, ...answering(21) });
        }),
      tableThenWords,
      ({ method }) => refused && method === "sendRichMessage",
    ),
  ),
);

it.live("attaches nothing in a private chat, nor a reminder in a group", () =>
  sentInGroup(
    (api, sent) =>
      Effect.gen(function* () {
        api.receive(message(20, { text: "Hi" }));
        yield* until(() => api.asked.some(({ body }) => body["text"] === "Noted."));
        expect(api.asked.some(({ body }) => "reply_parameters" in body)).toBe(false);

        api.receive(tagging(21, "hi"));
        yield* until(() => sent().length === 1);
        const threadId = yield* threadOf("-100");
        yield* lastTurn(threadId);
        api.receive(tagging(22, "and now?"));
        yield* soon(Effect.filterOrFail(idsOfInputs(threadId), (ids) => ids.length === 2));
        const reminder = randomUUID();
        const sql = yield* SqlClient.SqlClient;
        yield* sql`insert into events ${sql.insert({
          id: reminder,
          thread_id: threadId,
          type: "sent",
          data: JSON.stringify({ automationId: randomUUID(), content: [] }),
          created_at: 0,
        })}`;
        const { id: group } = yield* threadFor("telegram", "-100", "shared");
        const answered = (yield* readEvents(threadId)).find(
          ({ type }) => type === "model-responded",
        );

        expect(yield* questionFor(group, answered?.id ?? "")).toMatchObject(
          Option.some({ externalId: "21" }),
        );
        expect(yield* questionFor(group, reminder)).toEqual(Option.none());
      }),
    [{ id: "answer", times: 2, reply: [{ type: "text", text: "Noted." }] }, ...slowly],
  ),
);

it.live("still answers a group, and goes on, once the topic it was asked in is gone", () =>
  sentInGroup(
    (api, sent) =>
      Effect.gen(function* () {
        const inTopic = { is_topic_message: true, message_thread_id: 40 };
        const without = () => sent().filter((body) => !("message_thread_id" in body));
        api.receive(tagging(21, "where to?", inTopic));
        yield* until(() => without().length === 1);
        api.receive(tagging(22, "fail", inTopic));
        yield* until(() => without().length === 2);
        api.receive(tagging(23, "and now?"));
        yield* until(() => without().length === 3);

        expect(sent()).toMatchObject([
          { message_thread_id: 40, text: "<b>Here</b>.", ...answering(21) },
          { message_thread_id: 40, text: "Here." },
          { text: "Here." },
          { message_thread_id: 40, text: couldntAnswer.text, ...answering(22) },
          { message_thread_id: 40, text: couldntAnswer.text },
          couldntAnswer,
          { text: "<b>Here</b>.", ...answering(23) },
        ]);
      }),
    [
      { id: "here", times: 1, reply: [{ type: "text", text: "**Here**." }] },
      { id: "fails", times: 1, error: { status: 401, message: "Who?" } },
      { id: "again", reply: [{ type: "text", text: "**Here**." }] },
    ],
    ({ body }) => "message_thread_id" in body,
  ),
);

it.live("takes an edit that changes nothing as done", () =>
  Effect.gen(function* () {
    const api = yield* startTelegramBot("123:fake", bot.username);

    yield* serving(
      Effect.gen(function* () {
        const { sendCard, editCard } = yield* Telegram;
        const card = drawn(7, groupFailedNotice(en, null));
        const id = yield* sendCard(bot.token, card);

        yield* editCard(bot.token, id, card);
        yield* editCard(bot.token, id, { ...card, text: "Changed" });
        expect(api.asked.filter(({ method }) => method === "editMessageText")).toHaveLength(2);
      }),
      [],
      api.url,
      ServedWithTelegram,
    );
  }).pipe(Effect.scoped),
);
