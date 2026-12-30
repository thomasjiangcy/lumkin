import { proto } from "baileys";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, type Scope } from "effect";

import { en } from "@lumkin/words/en.ts";
import { lumkinWith } from "./local-workspaces.ts";
import { WhatsApp } from "#whatsapp/whatsapp.ts";
import {
  attends,
  type Phone,
  secretEdit,
  startWhatsApp,
  voteFor,
} from "./connections/whatsapp-server.ts";
import { calls, startEmulator } from "./emulator.ts";
import { lastResult } from "./in-a-group.ts";
import {
  eventually,
  type Home,
  inDatabase,
  type Person,
  savedBy,
  setTo,
  twoPeople,
  using,
  zoneWhere,
} from "./home.ts";

type Page = Effect.Success<ReturnType<typeof using>>;
type Server = Effect.Success<typeof startWhatsApp>;

const until = (done: () => boolean) =>
  eventually(Effect.suspend(() => (done() ? Effect.void : Effect.fail("Not yet"))));

const isSaved = ({ folder }: Person, text: string) => until(() => savedBy(folder).includes(text));

const aMoment = Effect.sleep(Duration.millis(300));

const asksTo = (text: string, name: string, more: object = {}) => ({
  id: name,
  times: 1,
  match: { textContains: text },
  reply: [{ type: "tool_call", name, arguments: { service: "whatsapp", ...more } }],
});

const rules = (word: string) => [
  asksTo("Connect WhatsApp", "settings__connect", { message: "Connect it?" }),
  asksTo("Disconnect WhatsApp", "settings__disconnect"),
  {
    id: "goes",
    match: { textContains: "</reaction>" },
    reply: [{ type: "text", text: "Booked." }],
  },
  {
    id: "offers",
    times: 1,
    match: { textContains: "A table for two" },
    reply: [{ type: "text", text: "Shall I book it?" }],
  },
  {
    id: "later",
    times: 1,
    match: { textContains: "take your time" },
    reply: [
      { type: "text", text: "I'll look into it." },
      { type: "tool_call", name: "settings__change", arguments: {} },
    ],
  },
  {
    id: "tags",
    match: { textContains: "about dinner" },
    reply: [{ type: "text", text: "@Cat, what would you like? Email cat@Cat.com" }],
  },
  { id: "reply", reply: [{ type: "text", text: `It's ${word}.` }] },
];

const withOneNumber = <A, E>(
  test: (given: {
    readonly server: Server;
    readonly phones: { readonly own: Phone; readonly ana: Phone; readonly ben: Phone };
    readonly people: { readonly ana: Person; readonly ben: Person };
    readonly hers: Page;
    readonly his: Page;
    readonly link: (page: Page, phone?: Phone) => Effect.Effect<ReadonlyArray<any>>;
    readonly pair: (page: Page, phone: Phone) => Effect.Effect<void, unknown, Scope.Scope>;
  }) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const server = yield* startWhatsApp;
    const phone = (...about: Parameters<Server["phone"]>) =>
      Effect.promise(() => server.phone(...about));
    const phones = {
      own: yield* phone("Lumkin", "15550000001", "9001"),
      ana: yield* phone("Ana", "15550000002", "9002"),
      ben: yield* phone("Ben", "15550000003", "9003"),
    };

    return yield* twoPeople(
      ([ana, ben], home) =>
        Effect.gen(function* () {
          const open = Effect.fnUntraced(function* (person: Person) {
            const model = yield* startEmulator(rules(person.word));
            const page = yield* using(home, person);

            yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
            return page;
          });
          const pair = (page: Page, phone: Phone) =>
            Effect.gen(function* () {
              const before = server.sent.length;

              yield* sendsLink(server, page, phone);
              yield* until(() => server.sent.length > before);
            });

          return yield* test({
            server,
            phones,
            people: { ana, ben },
            hers: yield* open(ana),
            his: yield* open(ben),
            link: (page, phone = phones.own) => linking(home, server, page, phone),
            pair,
          });
        }),
      () => lumkinWith({ whatsApp: WhatsApp.layerAt(server.server) }),
    );
  }).pipe(Effect.scoped);

const linking = (home: Home, server: Server, page: Page, phone: Phone) =>
  Effect.promise(async () => {
    const response = await fetch(`${home.url}/connections/whatsapp`, {
      method: "POST",
      headers: { cookie: page.cookie, origin: home.url },
    });
    const steps: Array<any> = [];
    let text = "";

    for await (const chunk of (response.body ?? new ReadableStream()).pipeThrough(
      new TextDecoderStream(),
    )) {
      const parts = (text + chunk).split("\n\n");

      text = parts.pop() ?? "";
      for (const part of parts) {
        const data = part.split("\n").find((line) => line.startsWith("data:"));

        if (data === undefined) {
          continue;
        }
        const step = JSON.parse(data.slice(5));

        steps.push(step);
        if (step.type === "code") {
          server.scans(phone, step.qr);
        }
      }
    }
    return steps;
  });

const sendsLink = Effect.fnUntraced(function* (server: Server, page: Page, phone: Phone) {
  const { text } = yield* page.ask("/connections/whatsapp/pairing", {});
  const said = new URL(JSON.parse(text).link).searchParams.get("text") ?? "";

  yield* Effect.promise(() => server.says(phone, said));
});

const statusOf = (page: Page) =>
  Effect.map(page.ask("/connections/whatsapp"), ({ text }) => JSON.parse(text));

const connectionOf = (page: Page) =>
  Effect.map(page.ask("/connections"), ({ text }) =>
    JSON.parse(text).find(({ kind }: { kind: string }) => kind === "whatsapp"),
  );

const told = (server: Server, { lid }: Phone) =>
  server.sent.filter(({ to }) => to === lid).map(({ text }) => text);

const number = "+15550000001";

it.live("links a number, pairs two people, and answers each from their own Lumkin", () =>
  withOneNumber(({ server, phones, people, hers, his, link, pair }) =>
    Effect.gen(function* () {
      const stranger = yield* Effect.promise(() => server.phone("Cat", "15550000004", "9004"));

      expect((yield* his.ask("/connections/whatsapp", {})).status).toBe(403);
      expect((yield* hers.ask("/connections/whatsapp/pairing", {})).status).toBe(404);
      yield* hers.send("Connect WhatsApp");
      yield* eventually(
        hers.events.pipe(
          Effect.filterOrFail(({ asks }) => asks.some(({ kind }: any) => kind === "whatsapp")),
        ),
      );

      const steps = yield* link(hers);
      expect(steps.map(({ type }) => type)).toEqual(["starting", "code", "linked"]);
      expect(steps.at(-1)).toEqual({ type: "linked", number, paired: false });
      expect(yield* statusOf(his)).toEqual({ number, paired: false });
      expect(yield* connectionOf(hers)).toBeUndefined();

      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* pair(his, phones.ben);
      expect(yield* statusOf(hers)).toEqual({ number, paired: true });
      expect((yield* hers.events).asks).toEqual([]);

      yield* Effect.promise(() => server.says(phones.ana, "Hello from the first."));
      yield* Effect.promise(() => server.says(phones.ben, "Hello from the second."));
      yield* Effect.promise(() => server.says(stranger, "Hello from outside."));
      yield* until(() =>
        [phones.ana, phones.ben].every((phone) => told(server, phone).length === 2),
      );
      yield* aMoment;

      expect(told(server, phones.ana)).toEqual([en.channelPaired, "It's apricot."]);
      expect(told(server, phones.ben)).toEqual([en.channelPaired, "It's walnut."]);
      expect(told(server, stranger)).toEqual([]);

      const [hersSaved, hisSaved] = [savedBy(people.ana.folder), savedBy(people.ben.folder)];
      expect(hersSaved).toContain("Hello from the first.");
      expect(hersSaved).not.toContain("Hello from the second.");
      expect(hisSaved).toContain("Hello from the second.");
      expect(hersSaved + hisSaved).not.toContain("Hello from outside.");
    }),
  ),
);

it.live("says when WhatsApp stops the number, and carries on once it's linked again", () =>
  withOneNumber(({ server, phones, people, hers, his, link, pair }) =>
    Effect.gen(function* () {
      const noon = yield* zoneWhere(12);

      yield* setTo(people.ana, "locale.time_zone", noon);
      yield* setTo(people.ben, "locale.time_zone", noon);
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* pair(his, phones.ben);

      server.refuses("403");
      server.drops();
      const blocked = yield* eventually(
        connectionOf(his).pipe(Effect.filterOrFail(({ problem }) => problem !== null)),
      );
      expect(blocked).toEqual({
        kind: "whatsapp",
        account: number,
        canReconnect: false,
        problem: "blocked",
      });
      expect(yield* connectionOf(hers)).toMatchObject({ canReconnect: true, problem: "blocked" });
      expect(yield* statusOf(hers)).toMatchObject({ number: null });
      yield* isSaved(people.ana, "WhatsApp blocked my number");
      yield* isSaved(people.ben, "until whoever runs Lumkin connects it again");

      server.refuses(undefined);
      const before = server.logins();
      expect((yield* link(hers)).at(-1)).toEqual({ type: "linked", number, paired: true });
      expect(yield* connectionOf(his)).toMatchObject({ problem: null });

      yield* until(() => server.logins() > before);
      yield* Effect.promise(() => server.says(phones.ben, "Are you back?"));
      yield* until(() => told(server, phones.ben).includes("It's walnut."));
    }),
  ),
);

it.live("disconnects from a tap on the card, only for the person who owns it", () =>
  withOneNumber(({ server, phones, hers, his, link, pair }) =>
    Effect.gen(function* () {
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* pair(his, phones.ben);

      yield* Effect.promise(() => server.says(phones.ben, "Disconnect WhatsApp"));
      yield* until(() => server.sent.some(({ buttons }) => buttons !== undefined));
      const card = server.sent.find(({ buttons }) => buttons !== undefined);
      expect(card?.to).toBe(phones.ben.lid);
      expect(card?.text).toContain(en.channelDisconnectHere);

      const accept = JSON.stringify(card?.buttons);
      const selectedId = /disconnect:[\w-]+/.exec(accept)?.[0] ?? "";
      const tap = proto.Message.fromObject({
        templateButtonReplyMessage: { selectedId, selectedDisplayText: "Disconnect" },
      });

      yield* Effect.promise(() => server.says(phones.ana, tap));
      yield* aMoment;
      expect(yield* statusOf(his)).toEqual({ number, paired: true });

      yield* Effect.promise(() => server.says(phones.ben, tap));
      yield* eventually(statusOf(his).pipe(Effect.filterOrFail(({ paired }) => paired === false)));
      expect(yield* statusOf(hers)).toEqual({ number, paired: true });
      expect(server.left).toEqual([]);
    }),
  ),
);

it.live("sends an answer again as the same message when its confirmation was lost", () =>
  withOneNumber(({ server, phones, hers, link, pair }) =>
    Effect.gen(function* () {
      const answers = () => server.sent.filter(({ text }) => text === "It's apricot.");

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);

      server.losesNextConfirmation();
      yield* Effect.promise(() => server.says(phones.ana, "Hello?"));
      yield* until(() => answers().length === 2);
      expect(new Set(answers().map(({ id }) => id)).size).toBe(1);

      yield* Effect.promise(() => server.says(phones.ana, "And now?"));
      yield* until(() => answers().length === 3);
      expect(new Set(answers().map(({ id }) => id)).size).toBe(2);
    }),
  ),
);

const tagging = (text: string) => ({
  extendedTextMessage: { text: `@9001 ${text}`, contextInfo: { mentionedJid: ["9001@lid"] } },
});

it.live("joins a group for whoever added it, and answers there only when it's tagged", () =>
  withOneNumber(({ server, phones, people, hers, his, link, pair }) =>
    Effect.gen(function* () {
      const cat = yield* Effect.promise(() => server.phone("Cat", "15550000004", "9004"));
      const said = (phone: Phone, text: Parameters<Server["saysIn"]>[2], group = family) =>
        Effect.promise(() => server.saysIn(group, phone, text));
      const answersIn = ({ id }: typeof family) => server.sent.filter(({ to }) => to === id);
      const family = server.group("Family", phones.ana, phones.ben, cat);
      const strangers = server.group("Strangers", cat, phones.ana);

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* pair(his, phones.ben);

      server.adds(strangers, cat);
      yield* until(() => server.leftGroups.includes(strangers.id));

      server.adds(family, phones.ana);
      const suggested = yield* said(cat, "Shall we have pasta?");
      yield* said(phones.ben, "I'm late today.");
      yield* aMoment;
      expect(answersIn(family)).toEqual([]);

      const asked = yield* said(phones.ben, tagging("what's for dinner?"));
      yield* until(() => answersIn(family).length === 1);
      expect(answersIn(family)).toMatchObject([{ text: "It's apricot.", quotes: asked }]);

      const saved = savedBy(people.ana.folder);
      expect(saved).toContain("Family");
      expect(saved).toContain("Shall we have pasta?");
      expect(saved).toContain("@Lumkin what's for dinner?");
      expect(savedBy(people.ben.folder)).not.toContain("pasta");

      yield* said(phones.ben, {
        extendedTextMessage: {
          text: "@9001 what does this need?",
          contextInfo: {
            mentionedJid: ["9001@lid"],
            stanzaId: suggested,
            participant: cat.lid,
            quotedMessage: { conversation: "Shall we have pasta?" },
          },
        },
      });
      yield* until(() => answersIn(family).length === 2);
      expect(savedBy(people.ana.folder)).toMatch(/"repliedTo":\{[^}]*"from":"Cat"/);
      expect(server.groupsAsked.filter((id) => id === family.id)).toHaveLength(1);

      server.renames(family, phones.ben, "Our family");
      yield* said(cat, "New name!");
      yield* eventually(
        Effect.sync(() => savedBy(people.ana.folder)).pipe(
          Effect.filterOrFail((saved) => saved.includes("Our family")),
        ),
      );
    }),
  ),
);

it.live("answers again in a group it was removed from and added back to", () =>
  withOneNumber(({ server, phones, hers, link, pair }) =>
    Effect.gen(function* () {
      const family = server.group("Family", phones.ana);
      const answers = () => server.sent.filter(({ to }) => to === family.id);

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      server.starts(family, phones.ana);
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("are you there?")));
      yield* until(() => answers().length === 1);

      server.turnsDown("403");
      const refused = server.groupsAsked.length;
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("still there?")));
      server.removes(family, phones.ana);
      yield* until(() => server.groupsAsked.length > refused);
      yield* aMoment;

      server.turnsDown(undefined);
      server.adds(family, phones.ana);
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("back again?")));
      yield* until(() => answers().length > 1);
    }),
  ),
);

it.live("shows a photo to the Lumkin of whoever sent it", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);

      yield* Effect.promise(async () =>
        server.says(
          phones.ana,
          await server.encloses({ image: Buffer.from("The photo"), caption: "What's this?" }),
        ),
      );
      yield* until(() => told(server, phones.ana).includes("It's apricot."));

      const saved = savedBy(people.ana.folder);
      expect(saved).toContain("What's this?");
      expect(saved).toMatch(/"type":"file","hash":"[^"]+"[^}]*"name":"photo.jpg"/);
    }),
  ),
);

it.live("hears about an edit however WhatsApp sends it, and only from who wrote the message", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const secret = Buffer.alloc(32, 7);
      const answers = () => told(server, phones.ana).filter((text) => text === "It's apricot.");
      const says = (said: Parameters<Server["says"]>[1]) =>
        Effect.promise(() => server.says(phones.ana, said));
      const saved = () => savedBy(people.ana.folder);
      const editTo = (id: string, text: string): proto.IMessage => ({
        protocolMessage: {
          type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
          key: { id },
          editedMessage: { conversation: text },
          timestampMs: 1_800_000_060_000,
        },
      });

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);

      const id = yield* says({
        extendedTextMessage: { text: "Lunch at one?" },
        messageContextInfo: { messageSecret: secret },
      });
      yield* until(() => answers().length === 1);
      yield* says(secretEdit({ id, by: phones.ana, secret }, "Lunch at two?"));
      yield* isSaved(people.ana, "Lunch at two?");
      yield* says(editTo(id, "Lunch at three?"));
      yield* says("Which is it?");
      yield* until(() => answers().length === 2);
      expect(saved()).toContain("Lunch at three?");
      expect(saved()).not.toContain("can't read yet");

      const family = server.group("Family", phones.ana, phones.ben);
      const suggested = "Shall we have pasta?";

      server.starts(family, phones.ana);
      const theirs = yield* Effect.promise(() => server.saysIn(family, phones.ben, suggested));
      yield* Effect.promise(() => server.saysIn(family, phones.ana, editTo(theirs, "Or soup?")));
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("what's planned?")));
      yield* until(() => server.sent.some(({ to }) => to === family.id));
      expect(saved()).toContain(suggested);
      expect(saved()).not.toContain("Or soup?");
    }),
  ),
);

it.live("knows which card a reply is to after drawing it again", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const cards = () => server.sent.filter(({ to }) => to === phones.ana.lid);

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* Effect.promise(() => server.says(phones.ana, "Disconnect WhatsApp"));
      yield* until(() => cards().some(({ buttons }) => buttons !== undefined));

      const buttons = JSON.stringify(cards().find(({ buttons }) => buttons !== undefined));
      const selectedId = /no:[\w-]+/.exec(buttons)?.[0] ?? "";
      const before = cards().length;

      yield* Effect.promise(() =>
        server.says(phones.ana, {
          templateButtonReplyMessage: { selectedId, selectedDisplayText: "No" },
        }),
      );
      yield* until(() => cards().length > before);
      yield* aMoment;

      const closed = cards().find(({ text }, index) => index >= before && text !== "It's apricot.");
      yield* Effect.promise(() =>
        server.says(phones.ana, {
          extendedTextMessage: {
            text: "What was this?",
            contextInfo: { stanzaId: closed?.id ?? "", participant: phones.own.lid },
          },
        }),
      );
      yield* eventually(
        Effect.suspend(() =>
          /What was this\?[^\n]*"repliedTo":\{"eventId"|"repliedTo":\{"eventId"[^\n]*What was this\?/.test(
            savedBy(people.ana.folder),
          )
            ? Effect.void
            : Effect.fail("Not yet"),
        ),
      );
    }),
  ),
);

it.live("reads who is tagged in a group by name, and tags people back", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const cat = yield* Effect.promise(() => server.phone("Cat", "15550000004", "9004"));
      const family = server.group("Family", phones.ana, phones.ben, cat);
      const answers = () => server.sent.filter(({ to }) => to === family.id);
      const said = (phone: Phone, text: Parameters<Server["saysIn"]>[2]) =>
        Effect.promise(() => server.saysIn(family, phone, text));

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      server.starts(family, phones.ana);
      yield* isSaved(people.ana, "Family");
      yield* said(cat, "Hi all");
      yield* isSaved(people.ana, "Hi all");
      yield* said(phones.ana, {
        extendedTextMessage: {
          text: "@9001 ask @9004 and @9005 about dinner",
          contextInfo: { mentionedJid: [phones.own.lid, cat.lid, "9005@lid"] },
        },
      });
      yield* until(() => answers().length === 1);

      expect(savedBy(people.ana.folder)).toContain("@Lumkin ask @Cat and @9005 about dinner");
      expect(answers()).toMatchObject([
        { text: "@9004, what would you like? Email cat@Cat.com", tags: [cat.lid] },
      ]);
    }),
  ),
);

it.live("only sends the answer, since WhatsApp can't send anything without a sound", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* Effect.promise(() => server.says(phones.ana, "Is it open, take your time"));
      yield* until(() => told(server, phones.ana).includes("It's apricot."));

      expect(savedBy(people.ana.folder)).toContain("I'll look into it.");
      expect(told(server, phones.ana)).toEqual([en.channelPaired, "It's apricot."]);
    }),
  ),
);

it.live("takes a reaction to its question as an answer, and reacts itself", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const says = (said: Parameters<Server["says"]>[1]) =>
        Effect.promise(() => server.says(phones.ana, said));

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      const asked = yield* says("A table for two");
      yield* until(() => told(server, phones.ana).at(-1) === "Shall I book it?");
      yield* aMoment;
      yield* says({
        reactionMessage: {
          key: { id: server.sent.at(-1)?.id ?? "", fromMe: false, remoteJid: phones.own.lid },
          text: "👍",
        },
      });
      yield* until(() => told(server, phones.ana).at(-1) === "Booked.");

      const [first] = yield* inDatabase(people.ana, (database) =>
        database.prepare("select max(seq) as seq from events where type = 'input'").all(),
      );
      yield* hers.ask("/connections/openai", {
        url: `${
          (yield* startEmulator([
            {
              id: "reacts",
              match: {},
              reply: [
                {
                  type: "tool_call",
                  name: "thread__react",
                  arguments: { messageId: first?.["seq"], reaction: "🙏" },
                },
              ],
            },
          ])).url
        }/v1`,
        key: "test",
      });
      yield* says("Thanks!");
      yield* until(() => server.sent.at(-1)?.reactsTo !== undefined);
      expect(server.sent.at(-1)).toMatchObject({ text: "🙏", reactsTo: asked });
    }),
  ),
);

it.live("stops using a message once it's deleted by who wrote it, or by who runs the group", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const model = yield* startEmulator([
        { id: "ok", match: {}, reply: [{ type: "text", text: "Noted." }] },
      ]);
      const family = server.group("Family", phones.ana, phones.ben);
      const answers = (to: string) => server.sent.filter((sent) => sent.to === to).length;
      const says = (said: Parameters<Server["says"]>[1]) =>
        Effect.promise(() => server.says(phones.ana, said));
      const said = (phone: Phone, text: Parameters<Server["saysIn"]>[2]) =>
        Effect.promise(() => server.saysIn(family, phone, text));
      const deleting = (id: string): proto.IMessage => ({
        protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE, key: { id } },
      });
      const lastAsked = Effect.map(calls(model.url), (all) => JSON.stringify(all.at(-1)));
      const findable = (text: string) =>
        inDatabase(people.ana, (database) =>
          database.prepare("select 1 from message_text where instr(text, ?) > 0").all(text),
        );

      yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      const before = answers(phones.ana.lid);
      const secret = yield* says("The gift is a kayak");
      yield* until(() => answers(phones.ana.lid) === before + 1);
      expect(yield* findable("kayak")).toHaveLength(1);
      yield* says(deleting(secret));
      yield* eventually(Effect.filterOrFail(findable("kayak"), (found) => found.length === 0));
      yield* says("What was it?");
      yield* until(() => answers(phones.ana.lid) === before + 2);
      expect(yield* lastAsked).toContain("[They deleted this message.]");
      expect(yield* lastAsked).not.toContain("kayak");

      server.starts(family, phones.ana);
      yield* isSaved(people.ana, "Family");
      const [pasta, soup, salad] = [
        yield* said(phones.ana, "Pasta?"),
        yield* said(phones.ben, "Soup?"),
        yield* said(phones.ben, "Salad?"),
      ];
      yield* said(phones.ben, deleting(pasta));
      yield* said(phones.ben, deleting(soup));
      yield* said(phones.ana, deleting(salad));
      yield* said(phones.ana, tagging("what's planned?"));
      yield* until(() => answers(family.id) === 1);
      expect(yield* lastAsked).toContain("Pasta?");
      expect(yield* lastAsked).not.toContain("Soup?");
      expect(yield* lastAsked).not.toContain("Salad?");
    }),
  ),
);

it.live("sends messages that disappear when the chat's messages do", () =>
  withOneNumber(({ server, phones, hers, link, pair }) =>
    Effect.gen(function* () {
      const day = 86_400;
      const family = server.group("Family", phones.ana, phones.ben);
      const timer = () => server.sent.at(-1)?.disappearsAfter;
      const says = (said: Parameters<Server["says"]>[1]) =>
        Effect.promise(() => server.says(phones.ana, said));

      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      yield* says({ extendedTextMessage: { text: "Hello", contextInfo: { expiration: day } } });
      yield* until(() => timer() === day);
      yield* says("Hello again");
      yield* until(() => timer() === undefined);

      family.timer = 7 * day;
      server.starts(family, phones.ana);
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("hello")));
      yield* until(() => timer() === 7 * day);
    }),
  ),
);

it.live("reads what the group said before it joined, once someone shares it and asks", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const model = yield* startEmulator([
        { id: "ok", match: {}, reply: [{ type: "text", text: "Lisbon." }] },
      ]);
      const cat = yield* Effect.promise(() => server.phone("Cat", "15550000004", "9004"));
      const family = server.group("Family", phones.ana, phones.ben, cat);
      const early = Array.from({ length: 12 }, (_, day) => ({
        by: cat,
        text: `Plan ${day + 1} for Lisbon`,
      }));
      const inGroup = () => server.sent.filter(({ to }) => to === family.id);

      yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      server.starts(family, phones.ana);
      yield* isSaved(people.ana, "Family");
      yield* Effect.promise(() =>
        server.sharesHistory(family, phones.ben, [...early, { by: phones.ben, text: "I'll pay" }]),
      );
      yield* isSaved(people.ana, "I'll pay");
      yield* aMoment;
      expect(inGroup()).toEqual([]);

      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("where to?")));
      yield* until(() => inGroup().length === 1);
      const asked = JSON.stringify((yield* calls(model.url)).at(-1));
      const at = [...early.map(({ text }) => text), "I'll pay", "where to?"].map((text) =>
        asked.indexOf(text),
      );
      expect(at).not.toContain(-1);
      expect(at).toEqual(at.toSorted((one, other) => one - other));
      expect(asked).toContain('from=\\"Cat\\"');
      expect(asked).toContain('from=\\"Ben\\"');
    }),
  ),
);

const reading = [
  {
    id: "read",
    match: { hasToolResult: true },
    reply: [{ type: "text", text: "That's how it stands." }],
  },
  {
    id: "reads",
    match: { textContains: "how does it stand" },
    reply: [{ type: "tool_call", name: "thread__read_polls", arguments: {} }],
  },
];

it.live("knows who voted for what and who is going, also when answers arrive together", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const model = yield* startEmulator(reading);
      const cat = yield* Effect.promise(() => server.phone("Cat", "15550000004", "9004"));
      const family = server.group("Family", phones.ana, phones.ben, cat);
      const secret = Buffer.alloc(32, 7);
      const said = (phone: Phone, message: Parameters<Server["saysIn"]>[2]) =>
        Effect.promise(() => server.saysIn(family, phone, message));
      const stands = Effect.fnUntraced(function* () {
        const before = server.sent.length;

        yield* said(phones.ana, tagging("how does it stand?"));
        yield* until(() => server.sent.length > before);
        return yield* lastResult(people.ana);
      });

      yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      server.starts(family, phones.ana);
      const poll = {
        id: yield* said(phones.ana, {
          pollCreationMessageV3: {
            name: "Dinner?",
            options: [{ optionName: "Ramen" }, { optionName: "Sushi" }],
            selectableOptionsCount: 0,
          },
          messageContextInfo: { messageSecret: secret },
        }),
        by: phones.ana,
        secret,
      };
      const picnic = {
        id: yield* said(phones.ana, {
          eventMessage: {
            name: "Picnic",
            location: { name: "The park" },
            startTime: 1_800_000_000,
          },
          messageContextInfo: { messageSecret: secret },
        }),
        by: phones.ana,
        secret,
      };
      yield* isSaved(people.ana, "Picnic");

      server.drops();
      yield* said(phones.ben, voteFor(poll, family.id, phones.ben, "Ramen", "Sushi"));
      yield* said(cat, voteFor(poll, family.id, cat, "Ramen"));
      yield* said(phones.ben, attends(picnic, family.id, phones.ben, { response: 1 }));
      yield* said(cat, attends(picnic, family.id, cat, { response: 3, extraGuestCount: 2 }));

      const first = yield* stands();
      expect(first).toContain('a poll: "Dinner?" with the options "Ramen", "Sushi"');
      expect(first).toContain('- "Ramen": 2 ("Ben", "Cat")\n- "Sushi": 1 ("Ben")');
      expect(first).toContain('an event: "Picnic", from 2027-01-15 08:00 UTC, at The park');
      expect(first).toContain(
        '- Going: "Ben"\n- Maybe: "Cat", bringing 2 more people\n- Not going: nobody',
      );

      yield* said(phones.ben, voteFor(poll, family.id, phones.ben));
      expect(yield* stands()).toContain('- "Ramen": 1 ("Cat")\n- "Sushi": nobody');
    }),
  ),
);

it.live("sends a poll and counts its votes", () =>
  withOneNumber(({ server, phones, people, hers, link, pair }) =>
    Effect.gen(function* () {
      const poll = { question: "Which day?", options: ["Friday", "Sunday"] };
      const model = yield* startEmulator([
        ...reading,
        {
          id: "polls",
          match: {},
          reply: [{ type: "tool_call", name: "thread__send_poll", arguments: poll }],
        },
      ]);
      const family = server.group("Family", phones.ana, phones.ben);

      yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
      yield* link(hers);
      yield* until(() => server.logins() > 0);
      yield* pair(hers, phones.ana);
      server.starts(family, phones.ana);
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("ask them")));
      const sent = () => server.sent.find(({ to, poll }) => to === family.id && poll);

      yield* until(() => sent() !== undefined);
      expect(sent()).toMatchObject({ text: "Which day?", poll: { options: poll.options } });
      yield* until(() => server.sent.at(-1)?.text === "That's how it stands.");

      const { id = "", poll: { secret } = { secret: Buffer.alloc(0) } } = sent() ?? {};
      const vote = voteFor({ id, by: phones.own, secret }, family.id, phones.ben, "Sunday");
      const before = server.sent.length;

      yield* Effect.promise(() => server.saysIn(family, phones.ben, vote));
      yield* Effect.promise(() => server.saysIn(family, phones.ana, tagging("how does it stand?")));
      yield* until(() => server.sent.length > before);
      expect(yield* lastResult(people.ana)).toContain('- "Friday": nobody\n- "Sunday": 1 ("Ben")');
    }),
  ),
);
