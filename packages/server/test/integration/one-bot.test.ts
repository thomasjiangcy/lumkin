import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, type Scope } from "effect";

import { lumkinWith } from "#cli/serve.ts";
import { Telegram } from "#connections/telegram.ts";
import { pairedWords, takenWords } from "#telegram/polling.ts";
import { startTelegramBot } from "./connections/telegram-api.ts";
import { startEmulator } from "./emulator.ts";
import {
  eventually,
  type Home,
  inDatabase,
  type Person,
  savedBy,
  twoPeople,
  using,
} from "./home.ts";

const token = "123:fake";
const username = "lumkin_home_bot";
const handle = `@${username}`;
const accounts = { ana: 7, ben: 8, stranger: 9 };
const herGroup = -100;
const hisGroup = -200;

type Bot = Effect.Success<ReturnType<typeof startTelegramBot>>;

const chatting = (bot: Bot) => {
  let last = 0;
  const arrives = (fields: Record<string, unknown>) => {
    last += 1;
    const update = { update_id: last, ...fields };
    bot.receive({ ...update, raw: update });
  };

  return {
    says: (from: number, text: string, chat = from) => {
      const id = last + 1;
      arrives({
        message: {
          message_id: id,
          date: 1_797_500_000,
          chat: { id: chat, type: chat < 0 ? "group" : "private" },
          from: { id: from, is_bot: false, first_name: `Person ${from}` },
          text,
          ...(text.startsWith(handle)
            ? { entities: [{ type: "mention", offset: 0, length: handle.length }] }
            : {}),
        },
      });
    },
    adds: (from: number, chat: number) =>
      arrives({
        my_chat_member: {
          chat: { id: chat, type: "group" },
          from: { id: from },
          old_chat_member: { status: "left" },
          new_chat_member: { status: "member" },
        },
      }),
    presses: (from: number, data: string) =>
      arrives({ callback_query: { id: `press-${last + 1}`, from: { id: from }, data } }),
    told: (chat: number) =>
      bot.asked
        .filter(({ method, body }) => method === "sendMessage" && body["chat_id"] === chat)
        .map(({ body }) => body["text"]),
    did: (method: string) => bot.asked.filter((each) => each.method === method),
  };
};

const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

const aMoment = Effect.sleep(Duration.millis(300));

const disconnects = {
  id: "disconnect",
  times: 1,
  match: { textContains: "Disconnect Telegram" },
  reply: [{ type: "tool_call", name: "disconnect", arguments: { service: "telegram" } }],
};

const connects = {
  id: "connect",
  times: 1,
  match: { textContains: "Connect Telegram" },
  reply: [{ type: "tool_call", name: "connect", arguments: { service: "telegram" } }],
};

const changesASetting = {
  id: "setting",
  times: 1,
  match: { textContains: "Show your steps" },
  reply: [
    { type: "tool_call", name: "update_setting", arguments: { key: "ui.show_steps", value: true } },
  ],
};

const withOneBot = <A, E>(
  test: (
    chat: ReturnType<typeof chatting>,
    people: {
      readonly ana: Person;
      readonly ben: Person;
      readonly hers: Page;
      readonly his: Page;
      readonly pair: (page: Page, account: number) => Effect.Effect<void, unknown, Scope.Scope>;
    },
    home: Home,
  ) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const bot = yield* startTelegramBot(token, username);
    const chat = chatting(bot);

    return yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const open = Effect.fnUntraced(function* (person: Person) {
            const model = yield* startEmulator([
              connects,
              disconnects,
              changesASetting,
              { id: "reply", reply: [{ type: "text", text: `It's ${person.word}.` }] },
            ]);
            const page = yield* using(home, person);

            yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
            return page;
          });
          const pair = (page: Page, account: number) =>
            Effect.gen(function* () {
              const { text } = yield* page.ask("/connections/telegram/pairing", {});
              const code = new URL(JSON.parse(text).link).searchParams.get("start");
              const before = chat.told(account).length;

              chat.says(account, `/start ${code}`);
              yield* until(() => chat.told(account).length > before);
            });

          return yield* test(
            chat,
            { ana, ben, hers: yield* open(ana), his: yield* open(ben), pair },
            home,
          );
        }),
      () => lumkinWith({ telegram: Telegram.layerAt(bot.url) }),
    );
  }).pipe(Effect.scoped);

type Page = Effect.Success<ReturnType<typeof using>>;

const statusOf = (page: Page) =>
  Effect.map(page.ask("/connections/telegram"), ({ text }) => JSON.parse(text));

const accept = Effect.fnUntraced(function* (page: Page) {
  const { asks } = yield* page.events;
  const { toolCallId } = asks.find(({ kind }: { kind: string }) => kind === "disconnect");

  expect((yield* page.ask(`/threads/main/asks/${toolCallId}/disconnect`, {})).status).toBe(204);
});

it.live("answers two people and two groups at once, each from the right Lumkin", () =>
  withOneBot((chat, { ana, ben, hers, his, pair }) =>
    Effect.gen(function* () {
      expect((yield* his.ask("/connections/telegram", { token })).status).toBe(403);
      expect((yield* hers.ask("/connections/telegram", { token })).status).toBe(200);
      expect(yield* statusOf(his)).toEqual({ bot: username, paired: false });

      yield* pair(hers, accounts.ana);
      yield* pair(his, accounts.ben);
      expect(chat.told(accounts.ana)).toEqual([pairedWords]);
      expect(chat.told(accounts.ben)).toEqual([pairedWords]);
      expect(yield* statusOf(his)).toEqual({ bot: username, paired: true });

      chat.adds(accounts.ana, herGroup);
      chat.adds(accounts.ben, hisGroup);
      chat.adds(accounts.stranger, -300);
      chat.says(accounts.ana, "Hello from the first.");
      chat.says(accounts.ben, "Hello from the second.");
      chat.says(accounts.stranger, "Hello from outside.");
      chat.says(accounts.ben, `${handle} hello in the first group.`, herGroup);
      chat.says(accounts.ana, `${handle} hello in the second group.`, hisGroup);
      chat.says(accounts.stranger, `${handle} hello in the third group.`, -300);

      yield* until(
        () =>
          [accounts.ana, accounts.ben].every((account) => chat.told(account).length === 2) &&
          [herGroup, hisGroup].every((group) => chat.told(group).length === 1),
      );
      yield* aMoment;

      expect(chat.told(accounts.ana)).toEqual([pairedWords, "It's apricot."]);
      expect(chat.told(accounts.ben)).toEqual([pairedWords, "It's walnut."]);
      expect(chat.told(herGroup)).toEqual(["It's apricot."]);
      expect(chat.told(hisGroup)).toEqual(["It's walnut."]);
      expect(chat.told(accounts.stranger)).toEqual([]);
      expect(chat.told(-300)).toEqual([]);
      expect(chat.did("leaveChat").map(({ body }) => body["chat_id"])).toEqual([-300]);

      const [hersSaved, hisSaved] = [savedBy(ana.folder), savedBy(ben.folder)];
      for (const [words, inHers, inHis] of [
        ["Hello from the first.", true, false],
        ["Hello from the second.", false, true],
        ["hello in the first group.", true, false],
        ["hello in the second group.", false, true],
        ["Hello from outside.", false, false],
        ["hello in the third group.", false, false],
      ] as const) {
        expect([hersSaved.includes(words), hisSaved.includes(words)], words).toEqual([
          inHers,
          inHis,
        ]);
      }
      expect(hersSaved + hisSaved).not.toContain(token);
    }),
  ),
);

it.live("keeps an account, its buttons and its groups with the person they belong to", () =>
  withOneBot((chat, { ana, hers, his, pair }) =>
    Effect.gen(function* () {
      yield* hers.ask("/connections/telegram", { token });
      yield* pair(hers, accounts.ana);
      yield* pair(his, accounts.ana);
      expect(chat.told(accounts.ana)).toEqual([pairedWords, takenWords]);
      expect(yield* statusOf(his)).toEqual({ bot: username, paired: false });

      yield* pair(his, accounts.ben);
      chat.says(accounts.ana, "Disconnect Telegram");
      yield* until(() => chat.told(accounts.ana).length === 4);
      const [card] = yield* inDatabase(ana, (database) =>
        database.prepare("select id from asks where answer is null").all(),
      );
      chat.presses(accounts.ben, `disconnect:${String(card?.["id"])}`);
      yield* until(() => chat.did("answerCallbackQuery").length === 1);
      expect(yield* statusOf(hers)).toEqual({ bot: username, paired: true });

      chat.adds(accounts.ana, herGroup);
      chat.says(accounts.ana, `${handle} hello.`, herGroup);
      yield* until(() => chat.told(herGroup).length === 1);
      chat.adds(accounts.ben, herGroup);
      chat.says(accounts.ana, `${handle} hello again.`, herGroup);
      yield* until(() => chat.told(herGroup).length === 2);
      expect(chat.told(herGroup)).toEqual(["It's apricot.", "It's walnut."]);

      const now = yield* Clock.currentTimeMillis;
      yield* inDatabase(ana, (database) =>
        database
          .prepare(
            `insert into automations
              (id, thread_id, message, trigger, enabled_at, created_at, changed_at)
              select ?, thread_id, 'Take the bins out.', ?, ?, 0, 0
              from external_threads where external_id = ?`,
          )
          .run(
            randomUUID(),
            JSON.stringify({ kind: "time", start: now - 1000 }),
            now - 60_000,
            String(herGroup),
          ),
      );
      yield* hers.send("Show your steps.");
      yield* eventually(
        inDatabase(ana, (database) =>
          database.prepare("select 1 from events where type = 'sent'").all(),
        ).pipe(Effect.filterOrFail((sent) => sent.length === 1)),
      );
      yield* aMoment;
      expect(chat.told(herGroup)).toHaveLength(2);
    }),
  ),
);

it.live("lets someone leave Telegram alone, and stops it for everyone when the bot goes", () =>
  withOneBot((chat, { ben, hers, his, pair }) =>
    Effect.gen(function* () {
      yield* his.send("Connect Telegram");
      yield* his.settled(1);
      expect((yield* his.events).asks).toEqual([]);

      yield* hers.ask("/connections/telegram", { token });
      yield* pair(hers, accounts.ana);
      yield* pair(his, accounts.ben);
      chat.adds(accounts.ben, hisGroup);

      yield* his.send("Disconnect Telegram");
      yield* his.settled(2);
      expect((yield* his.events).asks).toMatchObject([
        { from: { kind: "telegram", account: username, ends: "pairing" } },
      ]);
      yield* accept(his);
      expect(yield* statusOf(his)).toEqual({ bot: username, paired: false });

      chat.says(accounts.ben, "Are you there?");
      chat.says(accounts.ben, `${handle} are you there?`, hisGroup);
      chat.says(accounts.ana, "Hello.");
      yield* until(() => chat.told(accounts.ana).length === 2);
      yield* aMoment;
      expect(chat.told(accounts.ben)).toEqual([pairedWords]);
      expect(chat.told(hisGroup)).toEqual([]);
      expect(savedBy(ben.folder)).not.toMatch(/are you there\?/i);

      yield* pair(his, accounts.ben);
      chat.says(accounts.ben, `${handle} and now?`, hisGroup);
      yield* until(() => chat.told(hisGroup).length === 1);

      yield* hers.send("Disconnect Telegram");
      yield* hers.settled(1);
      expect((yield* hers.events).asks).toMatchObject([
        { from: { kind: "telegram", account: username, ends: "everyone" } },
      ]);
      yield* accept(hers);
      expect(yield* statusOf(his)).toEqual({ bot: null, paired: false });
      expect(yield* statusOf(hers)).toEqual({ bot: null, paired: false });
    }),
  ),
);
