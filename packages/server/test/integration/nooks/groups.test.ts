import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Option, Redacted, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Telegram } from "#telegram/telegram.ts";
import { WhatsApp } from "#whatsapp/whatsapp.ts";
import { Control } from "#control/control.ts";
import { GroupMembers } from "#external/group-members.ts";
import { NookChanges, whoHas } from "#nooks/changes.ts";
import { nooksInGroup } from "#nooks/nooks.ts";
import { MemberChannels } from "#member/channels.ts";
import { startTelegramBot } from "../connections/telegram-api.ts";
import { telegramForApps } from "../connections/telegram-app.ts";
import { chatting } from "../chatting.ts";
import { calls, setRules } from "../emulator.ts";
import {
  eventually,
  type Home,
  inControl,
  inDatabase,
  inFile,
  type Person,
  second,
} from "../home.ts";
import { accounts, club, family, inAGroup, token, until, username } from "../in-a-group.ts";
import { offersIn } from "../offers-in.ts";
import { says } from "./chatting.ts";
import {
  Publishing,
  publishingIn,
  startThings,
  startThingsCalled,
  thingsIn,
} from "./publishing-things.ts";

const madeIn = (home: Home, name: string, identifier: string) =>
  startThingsCalled(name, identifier).pipe(Effect.provide(publishingIn(home.root)), Effect.scoped);

const isPosted = (chat: ReturnType<typeof chatting>, group: number) =>
  until(() => chat.told(group).some((said) => String(said).includes("shared with everyone here")));

it.live("lets a group do what its level says with its own nooks, and reach nothing else", () =>
  inAGroup(({ home, chat, does, allows, inChat, modelAt, theirs }) =>
    Effect.gen(function* () {
      const { id, ownerId } = yield* thingsIn(home);
      const secret = yield* madeIn(home, "Secret plans", "plans");
      const clubs = yield* madeIn(home, "Reading list", "reading");
      const share = (nook: string, group: string, level: string) =>
        does("nook__share", { nook, with: group, level });
      const allow = (nook: string, group: string, level: string) =>
        Effect.andThen(share(nook, group, level), allows);
      const add = 'return await things.addItem({ title: "Eggs" })';
      const read = "return (await things.items({ done: false })).map(({ title }) => title)";

      expect(yield* inChat(accounts.guest, read)).toBe("There is no tool named codemode.");

      expect(yield* allow("Things", "family", "see")).toBe(
        "The owner allowed it. Everyone in Family can see what's in it, by opening it there or asking you. Those with a Lumkin here also have it among their nooks. It's being posted in Family now, with a way to open it.",
      );
      yield* isPosted(chat, family);
      expect(yield* share("Things", "Family", "change")).toBe(
        "A group can see a nook or use it, but not have it changed.",
      );
      expect(yield* share("Things", "Cousins", "see")).toBe(
        "Nobody here is called Cousins. There's Noor, the group Family, the group Book club.",
      );
      yield* allow("Reading list", "Book club", "use");
      yield* isPosted(chat, club);
      expect(yield* inChat(accounts.guest, read)).toContain('"Bread",\n  "Milk"');
      expect(yield* inChat(accounts.guest, add)).toContain("things has no addItem");

      const request = (yield* calls(modelAt))
        .map((call) => JSON.stringify(call))
        .findLast((call) => call.includes("shares with this group, Things"));
      expect(request).toContain("codemode");
      expect(request).toContain(`${home.url}/nooks/${id}. Give that link`);
      for (const hidden of [
        secret.id,
        clubs.id,
        "Secret plans",
        "Reading list",
        "nook__",
        "email.search",
      ]) {
        expect(request, hidden).not.toContain(hidden);
      }

      yield* allow("Things", "Family", "use");
      yield* inChat(accounts.guest, add);
      yield* inChat(accounts.noor, add);
      yield* inChat(accounts.sam, add);
      expect(yield* inChat(accounts.sam, read)).toContain('"Eggs",\n  "Eggs",\n  "Eggs"');
      const writers = yield* inFile(join(home.root, "nooks", id, "nook.db"), (database) =>
        database
          .prepare("select member_id from writes where through = 'lumkin' order by seq")
          .all()
          .map((row) => row["member_id"]),
      );
      expect(writers).toEqual([expect.any(String), second, ownerId]);
      expect([second, ownerId]).not.toContain(writers[0]);

      for (const code of [
        "return await plans.items({ done: false })",
        "return await reading.items({ done: false })",
        'return await email.search({ from: "noor" })',
        'return await docs("plans")',
        'return await docs("email")',
      ]) {
        expect(yield* inChat(accounts.guest, code), code).toMatch(/^\[The script failed: /);
      }
      expect(yield* inChat(accounts.guest, read, club)).toMatch(/^\[The script failed: /);
      expect(
        yield* inChat(accounts.guest, "return await reading.items({ done: false })", club),
      ).toBe("[Returned]\n[]");
      for (const nookId of [secret.id, clubs.id]) {
        expect((yield* theirs.ask(`/api/nooks/${nookId}`)).status).toBe(404);
      }

      yield* share("Things", "Family", "");
      expect(yield* inChat(accounts.guest, read)).toBe("There is no tool named codemode.");
    }),
  ),
);

it.live("opens a group's nook to whoever is in the group, also after it's upgraded", () =>
  inAGroup(({ home, bot, chat, does, allows, theirs }) =>
    Effect.gen(function* () {
      const { id, first } = yield* thingsIn(home);
      const outcomes = Effect.gen(function* () {
        const listed = yield* theirs.ask("/api/nooks");
        const add = yield* theirs.ask(`/api/nooks/${id}/calls`, {
          function: "addItem",
          input: { title: "Eggs" },
          version: first,
        });

        return [JSON.parse(listed.text).length, add.status];
      });

      yield* does("nook__share", { nook: "Things", with: "Family", level: "use" });
      yield* allows;
      yield* does("nook__share", { nook: "Things", with: "Book club", level: "see" });
      yield* allows;
      expect(yield* outcomes).toEqual([0, 404]);

      bot.becomesIn(-101, accounts.noor, { status: "member" });
      chat.becomesSupergroup(family, -101);
      yield* eventually(outcomes.pipe(Effect.filterOrFail(([, status]) => status === 200)));

      yield* does("nook__share", { nook: "Things", with: "Noor", level: "see" });
      yield* allows;
      expect(yield* outcomes).toEqual([1, 200]);

      yield* inControl(
        home,
        Effect.flatMap(
          Control,
          (control) => control`update linked_groups set member_id = ${second}`,
        ),
      );
      expect(yield* outcomes).toEqual([1, 403]);
    }),
  ),
);

it.live("tells who's in the group of a change, and holds up no write to find that out", () =>
  Effect.gen(function* () {
    const bot = yield* startTelegramBot(token, username);
    const { layer } = telegramForApps(Redacted.make(token));

    yield* Effect.gen(function* () {
      const control = yield* Control;
      const { connect } = yield* Telegram;
      const { id, ownerId, call } = yield* startThings;
      const group = { provider: "telegram", external_id: String(family), created_at: 0 };

      yield* connect({ token: Redacted.make(token), username });
      yield* control`insert into members (id, created_at) values (${second}, 0)`;
      yield* control`insert into linked_accounts ${control.insert({
        ...group,
        external_id: String(accounts.noor),
        member_id: second,
      })}`;
      yield* control`insert into linked_groups ${control.insert({ ...group, member_id: ownerId })}`;
      yield* control`insert into nook_groups ${control.insert({ ...group, nook_id: id, level: "use" })}`;
      const inFamily = nooksInGroup({ provider: "telegram", externalId: String(family) });

      expect(yield* whoHas(id)).toEqual([ownerId]);
      yield* TestClock.adjust(Duration.minutes(1));
      bot.becomesIn(family, accounts.noor, { status: "member" });
      expect(yield* whoHas(id)).toEqual([ownerId, second]);

      const heard = yield* (yield* NookChanges).listen;
      yield* call("addItem", { title: "Bread" });
      expect(yield* Stream.runHead(heard)).toEqual(
        Option.some({ nookId: id, memberIds: [ownerId, second] }),
      );
      expect(yield* inFamily).toMatchObject([{ id }]);

      yield* TestClock.adjust(Duration.minutes(1));
      bot.saysNothingOfMembers();
      yield* call("addItem", { title: "Milk" });
      expect(yield* call("items", { done: false })).toHaveLength(2);

      yield* control`update linked_groups set member_id = ${second}`;
      expect(yield* whoHas(id)).toEqual([ownerId]);
      expect(yield* inFamily).toEqual([]);
    }).pipe(
      Effect.provide(
        GroupMembers.layer.pipe(
          Layer.provide(MemberChannels.pipe(Layer.provide(WhatsApp.layer))),
          Layer.provideMerge(Telegram.layerAt(bot.url, layer)),
          Layer.provideMerge(Publishing),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

it.live("asks Telegram who's in a group, and again after a minute", () =>
  Effect.gen(function* () {
    const bot = yield* startTelegramBot(token, username);
    const { layer } = telegramForApps(Redacted.make(token));
    const telegram = Telegram.layerAt(bot.url, layer);

    yield* Effect.gen(function* () {
      const { connect } = yield* Telegram;
      const { has } = yield* GroupMembers;
      const isIn = (account: number) =>
        has({ provider: "telegram", externalId: String(family) }, String(account));
      const present: ReadonlyArray<readonly [number, object, boolean]> = [
        [1, { status: "creator" }, true],
        [2, { status: "administrator" }, true],
        [3, { status: "member" }, true],
        [4, { status: "restricted", is_member: true }, true],
        [5, { status: "restricted", is_member: false }, false],
        [6, { status: "left" }, false],
        [7, { status: "kicked" }, false],
      ];

      expect(yield* isIn(8)).toBe(false);
      yield* connect({ token: Redacted.make(token), username });
      for (const [account, membership, expected] of present) {
        bot.becomesIn(family, account, membership);
        expect(yield* isIn(account), JSON.stringify(membership)).toBe(expected);
      }
      expect(yield* has({ provider: "another", externalId: String(family) }, "1")).toBe(false);

      bot.becomesIn(family, 1, { status: "left" });
      expect(yield* isIn(1)).toBe(true);
      yield* TestClock.adjust(Duration.minutes(1));
      expect(yield* isIn(1)).toBe(false);
    }).pipe(
      Effect.provide(
        GroupMembers.layer.pipe(
          Layer.provide(MemberChannels.pipe(Layer.provide(WhatsApp.layer))),
          Layer.provideMerge(telegram),
          Layer.provideMerge(Publishing),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

it.live(
  "puts someone's nooks on buttons in their own chat, and leaves links everywhere else",
  () => {
    const origin = "https://lumkin.test";
    let refuses = false;

    return inAGroup(
      ({ home, bot, chat, modelAt, theirs }) =>
        Effect.gen(function* () {
          const { id } = yield* thingsIn(home);
          yield* theirs.ask("/connections/openai", {
            url: `${modelAt}/v1`,
            key: "key",
            model: "a-model",
          });
          const link = `${origin}/nooks/${id}`;
          const other = `${origin}/nooks/00000000-0000-4000-8000-000000000009`;
          const linked = `Your <a href="${link}">list</a>, not <a href="${other}">this</a>.`;
          const toldAfter = Effect.fnUntraced(function* (account: number, to = account, count = 1) {
            const told = () =>
              bot.asked.filter(
                ({ method, body }) => method === "sendMessage" && body["chat_id"] === to,
              );
            const before = told().length;

            chat.says(account, to < 0 ? `@${username} where?` : "Where?", to);
            yield* until(() => told().length === before + count);

            return told()
              .slice(before)
              .map(({ body }) => ({ text: body["text"], buttons: body["reply_markup"] }));
          });
          const button = {
            text: 'Your list, not <a href="' + other + '">this</a>.',
            buttons: {
              inline_keyboard: [
                [{ text: "Open Things", web_app: { url: `${origin}/telegram/nooks/${id}` } }],
              ],
            },
          };
          const plain = { text: linked, buttons: undefined };

          yield* setRules(modelAt, [
            {
              id: "where",
              match: {},
              reply: [says(`Your [list](${link}), not [this](${other}).`)],
            },
          ]);
          expect(yield* toldAfter(accounts.sam)).toEqual([button]);
          expect(yield* toldAfter(accounts.noor)).toEqual([plain]);
          expect(yield* toldAfter(accounts.sam, family)).toEqual([plain]);

          refuses = true;
          expect(yield* toldAfter(accounts.sam, accounts.sam, 2)).toEqual([button, plain]);
        }),
      origin,
      ({ body }) => refuses && JSON.stringify(body).includes("web_app"),
    );
  },
);

const startsAt = (nook: string) =>
  `https://t.me/${username}?startapp=${Buffer.from(nook).toString("base64url")}`;

const sentTo = (bot: Effect.Success<ReturnType<typeof startTelegramBot>>, chat: number) =>
  bot.asked
    .filter(({ method, body }) => method === "sendMessage" && body["chat_id"] === chat)
    .map(({ body }) => ({ text: body["text"], buttons: body["reply_markup"] }));

const steps = (first: string) =>
  [
    first,
    "",
    "1. Copy the address below",
    `2. Send <code>/mybots</code> to BotFather and pick @${username}`,
    "3. Tap Bot Settings, Configure Mini App, then Enable Mini App",
    "4. Paste the address",
  ].join("\n");

const stepButtons = {
  inline_keyboard: [
    [{ text: "Copy address", copy_text: { text: "https://lumkin.test/telegram" } }],
    [{ text: "Open BotFather", url: "https://t.me/BotFather" }],
  ],
};

it.live("has its bot set up once, then posts nooks in groups with a button", () =>
  inAGroup(
    ({ home, bot, chat, does, allows, modelAt }) =>
      Effect.gen(function* () {
        const { id } = yield* thingsIn(home);
        const share = (group: string, level: string) =>
          Effect.andThen(does("nook__share", { nook: "Things", with: group, level }), allows);
        const posted = {
          text: "Things is shared with everyone here now. You can ask me about it too.",
          buttons: { inline_keyboard: [[{ text: "Open Things", url: startsAt(id) }]] },
        };
        const isSteps = ({ text }: { readonly text: unknown }) =>
          String(text).includes("BotFather");
        const cards = () => sentTo(bot, accounts.sam).filter(isSteps);

        expect(yield* share("Family", "see")).toContain("It isn't posted in Family yet");
        yield* until(() => cards().length > 0);
        expect(cards()).toEqual([
          {
            text: steps(
              "Telegram needs your Lumkin's address before nooks can open in groups. You only do this once.",
            ),
            buttons: stepButtons,
          },
        ]);
        expect(sentTo(bot, family)).toHaveLength(1);

        bot.enablesMiniApp();
        expect(yield* share("Book club", "use")).toContain("It's being posted in Book club now");
        yield* until(() => chat.told(accounts.sam).some((said) => String(said).startsWith("That")));
        expect(chat.told(accounts.sam).at(-1)).toBe(
          "That worked. Things is in Family now. Things is in Book club now.",
        );
        yield* until(() => [family, club].every((group) => sentTo(bot, group).length === 2));
        expect(sentTo(bot, family).slice(1)).toEqual([posted]);
        expect(sentTo(bot, club).slice(1)).toEqual([posted]);
        expect(chat.did("editMessageText").map(({ body }) => body["text"])).toEqual([
          "Telegram has your Lumkin's address now.",
        ]);

        expect(yield* share("Family", "use")).toContain("They haven't been told about this");

        const other = yield* madeIn(home, "Secret plans", "plans");
        const secret = `https://lumkin.test/nooks/${other.id}`;
        yield* setRules(modelAt, [
          {
            id: "where",
            match: {},
            reply: [
              says(`[Milk](https://lumkin.test/nooks/${id}/items/2), not [this](${secret}).`),
            ],
          },
        ]);
        chat.says(accounts.guest, `@${username} where?`, family);
        yield* until(() => sentTo(bot, family).length === 3);
        expect(sentTo(bot, family).at(-1)).toEqual({
          text: `Milk, not <a href="${secret}">this</a>.`,
          buttons: { inline_keyboard: [[{ text: "Milk", url: startsAt(`${id}/items/2`) }]] },
        });
        expect(cards()).toHaveLength(1);
      }),
    "https://lumkin.test",
  ),
);

const offeredTo = Effect.fnUntraced(function* (
  person: Person,
  chat: ReturnType<typeof chatting>,
  account: number,
) {
  const before = chat.told(account).length;

  chat.says(account, "Hi.");
  yield* until(() => chat.told(account).length > before);

  return yield* inDatabase(person, (database) =>
    offersIn(
      database
        .prepare(
          `select data from events
          where type = 'instructions' and thread_id = (
            select thread_id from external_threads where external_id = ?
          ) order by seq`,
        )
        .all(String(account))
        .map((row) => JSON.parse(String(row["data"]))),
    ),
  );
});

const isSharedWithFamily = (home: Home, id: string) =>
  inControl(
    home,
    Effect.flatMap(
      Control,
      (control) => control`insert into nook_groups
        select id, 'telegram', ${String(family)}, 'use', 1, 1 from nooks where id = ${id}`,
    ),
  );

it.live("sends the steps once when it links a nook that a group can't open yet", () =>
  inAGroup(
    ({ home, bot, chat, sam, modelAt }) =>
      Effect.gen(function* () {
        const { id } = yield* thingsIn(home);
        const link = `https://lumkin.test/nooks/${id}`;
        const isSteps = ({ text }: { readonly text: unknown }) =>
          String(text).includes("BotFather");
        const cards = () => sentTo(bot, accounts.sam).filter(isSteps);
        const asked = Effect.fnUntraced(function* (group: number) {
          const before = sentTo(bot, group).length;

          chat.says(accounts.guest, `@${username} where?`, group);
          yield* until(() => sentTo(bot, group).length > before);

          return sentTo(bot, group).slice(before);
        });

        yield* isSharedWithFamily(home, id);
        yield* setRules(modelAt, [
          { id: "where", match: {}, reply: [says(`It's [here](${link}).`)] },
        ]);
        const linked = { text: `It's <a href="${link}">here</a>.`, buttons: undefined };

        expect(yield* asked(club)).toEqual([linked]);
        expect(yield* asked(family)).toEqual([linked]);
        yield* until(() => cards().length > 0);
        expect(cards()).toEqual([
          {
            text: steps(
              "Telegram needs your Lumkin's address before nooks can open in groups. You only do this once.",
            ),
            buttons: stepButtons,
          },
        ]);
        expect(yield* asked(family)).toEqual([linked]);
        expect(yield* offeredTo(sam, chat, accounts.sam)).not.toHaveProperty("group_nooks");

        const before = sentTo(bot, family).length;
        bot.enablesMiniApp();
        yield* until(() => sentTo(bot, family).length > before);
        yield* until(() => chat.told(accounts.sam).some((said) => String(said).startsWith("That")));
        const button = { inline_keyboard: [[{ text: "Open Things", url: startsAt(id) }]] };
        expect(sentTo(bot, family).slice(before)).toEqual([
          {
            text: "Things is shared with everyone here now. You can ask me about it too.",
            buttons: button,
          },
        ]);
        expect(yield* asked(family)).toEqual([{ text: "It's here.", buttons: button }]);
        expect(yield* asked(club)).toEqual([linked]);
        expect(cards()).toHaveLength(1);
      }),
    "https://lumkin.test",
  ),
);

it.live("offers to set up nooks in groups, and then sends no steps when it links one", () =>
  inAGroup(
    ({ home, bot, chat, sam, does, allows, modelAt }) =>
      Effect.gen(function* () {
        const offered = offeredTo(sam, chat, accounts.sam);

        expect(yield* offered).not.toHaveProperty("group_nooks");
        const { id } = yield* thingsIn(home);
        expect(yield* offered).toHaveProperty("group_nooks", []);

        yield* inDatabase(sam, (database) =>
          database
            .prepare(
              `insert into offers (id, thread_id, offer, about, created_at)
              select 'offered', id, 'group_nooks', 'Things in Family', 1 from threads where main = 1`,
            )
            .run(),
        );
        expect(yield* offered).toHaveProperty("group_nooks", []);
        yield* isSharedWithFamily(home, id);
        yield* setRules(modelAt, [
          { id: "where", match: {}, reply: [says(`[Here](https://lumkin.test/nooks/${id})`)] },
        ]);
        for (const count of [2, 3]) {
          chat.says(accounts.guest, `@${username} where?`, family);
          yield* until(() => sentTo(bot, family).length === count);
        }
        yield* offered;
        expect(JSON.stringify(sentTo(bot, accounts.sam))).not.toContain("BotFather");

        bot.enablesMiniApp();
        yield* does("nook__share", { nook: "Things", with: "Book club", level: "see" });
        yield* allows;
        expect(yield* offered).not.toHaveProperty("group_nooks");
      }),
    "https://lumkin.test",
  ),
);

it.live("tells only whoever connected the bot how nooks open in groups", () =>
  inAGroup(
    ({ chat, modelAt, theirs }) =>
      Effect.gen(function* () {
        yield* theirs.ask("/connections/openai", {
          url: `${modelAt}/v1`,
          key: "key",
          model: "a-model",
        });
        const toldIn = Effect.fnUntraced(function* (account: number) {
          const before = chat.told(account).length;

          chat.says(account, "How do nooks open in groups?");
          yield* until(() => chat.told(account).length > before);

          return JSON.stringify((yield* calls(modelAt)).at(-1));
        });

        expect(yield* toldIn(accounts.sam)).toContain(
          `pick @${username}, tap Bot Settings, Configure Mini App, Enable Mini App, then paste https://lumkin.test/telegram.`,
        );
        expect(yield* toldIn(accounts.noor)).not.toContain("Configure Mini App");
      }),
    "https://lumkin.test",
  ),
);

it.live("asks whoever connected the bot when someone else shares first", () =>
  inAGroup(
    ({ home, bot, chat, theirs }) =>
      Effect.gen(function* () {
        const { id, first } = yield* thingsIn(home);
        const cousins = -300;
        const changes = theirs.ask(`/api/nooks/${id}/calls`, {
          function: "addItem",
          input: { title: "Eggs" },
          version: first,
        });

        chat.adds(accounts.noor, cousins);
        chat.says(accounts.noor, "hello", cousins, "Cousins");
        yield* inControl(
          home,
          Effect.gen(function* () {
            const control = yield* Control;

            yield* eventually(
              control`select 1 from linked_groups where external_id = ${String(cousins)}`.pipe(
                Effect.filterOrFail((found) => found.length > 0),
              ),
            );
            yield* control`update nooks set owner_id = ${second} where id = ${id}`;
            yield* control`insert into nook_groups ${control.insert({
              nook_id: id,
              provider: "telegram",
              external_id: String(cousins),
              level: "use",
              created_at: 0,
            })}`;
          }),
        );
        const before = sentTo(bot, accounts.sam).length;

        expect((yield* changes).status).toBe(200);
        yield* until(() => sentTo(bot, accounts.sam).length > before);
        expect(sentTo(bot, accounts.sam).slice(before)).toEqual([
          {
            text: steps(
              "Noor wants to share a nook with a group. Telegram needs your Lumkin's address first. You only do this once.",
            ),
            buttons: stepButtons,
          },
        ]);

        bot.enablesMiniApp();
        yield* changes;
        yield* until(
          () =>
            sentTo(bot, cousins).length === 1 && chat.told(accounts.sam).at(-1) === "That worked.",
        );
        expect(JSON.stringify(sentTo(bot, cousins))).toContain(startsAt(id));
        expect(JSON.stringify(sentTo(bot, accounts.sam))).not.toMatch(/Things|Cousins/);
      }),
    "https://lumkin.test",
  ),
);
