import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { threadFor } from "#external/threads.ts";
import { saveNote, searchNotes } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import { embedNotes } from "#notes/vectors.ts";
import { writeNotes } from "#notes/writer.ts";
import type { Draft, Written } from "#notes/written.ts";
import { recordOffers } from "#offers/made.ts";
import { personFor } from "#people.ts";
import { toListeners } from "#updates.ts";
import { here, WithModel, WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { main, NewDatabase, owner } from "./new-database.ts";
import { logged } from "./logged.ts";

const Services = WithoutModel.pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const WithTheModel = WithModel.pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const says = (threadId: string, text: string, by: object = { authorId: owner }) =>
  logged(threadId, "input", {
    queueId: randomUUID(),
    receivedAt: 0,
    content: [{ type: "text", text }],
    ...by,
  });

const draft = (from: number, text: string, more: Partial<Draft> = {}): Draft => ({
  how: "new",
  replaces: [],
  from: [from],
  text,
  matters_when: "planning.",
  true_from: null,
  true_until: null,
  pinned: false,
  ...more,
});

const answers = (
  notes: ReadonlyArray<Draft>,
  match = {},
  offers: Written["offers"] = [],
  answered: Written["answered"] = [],
) => ({
  id: randomUUID(),
  match,
  reply: [{ type: "object", value: { notes, skipped: [], offers, answered } }],
});

const again = { textContains: "What's wrong with it" };

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.String })) }),
    ),
  }),
);

const writer = Effect.gen(function* () {
  const { url } = yield* startEmulator([]);

  return {
    write: (threadId: string, rules: ReadonlyArray<unknown>) =>
      Effect.andThen(
        setRules(url, rules),
        writeNotes(threadId).pipe(Effect.provide(emulatedModel(url))),
      ),
    asked: Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked)).pipe(
      Effect.map((all) => all.map(({ messages }) => messages.at(-1)?.parts[0]?.text ?? "")),
    ),
  };
});

const kept = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql`
    select text, writer, true_until as until, group_id as "group", why as replacedAs,
      exists (select 1 from pinned_notes where note_id = notes.id) as pinned
    from notes left join note_access on note_access.note_id = notes.id
    left join note_replacements on note_replacements.note_id = notes.id
    order by notes.rowid
  `;
});

it.live("writes notes on what's new in a thread, once", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const old = yield* saveNote(main, {
      text: "Mei can't eat prawns.",
      mattersWhen: "choosing food.",
      messages: [yield* says(main, "Mei can't have prawns.")],
      pinned: true,
    });
    const news = yield* says(main, "Mei can eat prawns now, just not crab.");
    yield* logged(main, "tool-started", { toolCallId: "a", name: "web__search", arguments: {} });
    yield* logged(main, "tool-finished", { toolCallId: "a", content: [], isError: false });
    const trip = yield* says(main, "We're in Osaka until 5 January 2030.");

    yield* write(main, [
      answers([
        draft(news, "Mei can eat prawns, but not crab.", {
          how: "changed",
          replaces: [shortId(old)],
        }),
        draft(trip, "The family is in Osaka.", { true_until: "2030-01-05" }),
        draft(trip, "", { how: "same", replaces: [shortId(old)], text: null }),
      ]),
    ]);

    const note = { writer: "background", group: null, until: null, replacedAs: null, pinned: 0 };
    expect(yield* kept).toEqual([
      { ...note, text: "Mei can't eat prawns.", writer: "reply", replacedAs: "changed", pinned: 1 },
      { ...note, text: "Mei can eat prawns, but not crab.", pinned: 1 },
      { ...note, text: "The family is in Osaka.", until: "2030-01-05" },
    ]);
    const [message] = yield* asked;
    expect(message).toContain(
      `{"id":"${shortId(old)}","text":"Mei can't eat prawns.","true_from":null,"true_until":null,"said_by":["The owner"],"said_on":"1970-01-01","known_to":"private","pinned":true}`,
    );
    expect(message).toContain(
      `{"id":${news},"at":"1970-01-01 00:00","from":"The owner","text":"Mei can eat prawns now, just not crab."}`,
    );

    yield* write(main, [answers([draft(trip, "Again.")])]);
    expect(yield* asked).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("keeps what Lumkin offered to do, once, even when its notes had to be written again", () =>
  Effect.gen(function* () {
    const { write } = yield* writer;
    const sql = yield* SqlClient.SqlClient;
    const offers = [{ offer: "nook", about: "the suite costs", answer: null }] as const;
    const costs = yield* says(main, "The engineer was $900. What's left?");

    yield* write(main, [
      answers([draft(costs, "The engineer cost $900.")], again, offers),
      answers([draft(costs, "")], {}, offers),
    ]);
    yield* says(main, "Thanks.");
    yield* write(main, [answers([])]);

    expect(yield* sql`select thread_id as thread, offer, about from offers`).toEqual([
      { thread: main, offer: "nook", about: "the suite costs" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("keeps whether an offer was taken up or turned down, wherever they answered it", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const sql = yield* SqlClient.SqlClient;
    const { threadId: telegram } = yield* threadFor("telegram", "42", "private");
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const kept = sql`select about, answer from offers order by about`;

    yield* recordOffers(family, [{ offer: "schedule", about: "who cooks" }]);
    yield* says(main, "Yes to the page.");
    yield* write(main, [
      answers([], {}, [
        { offer: "nook", about: "the suite costs", answer: "yes" },
        { offer: "email", about: "the school's emails", answer: null },
        { offer: "calendar", about: "their week", answer: null },
      ]),
    ]);
    const [email] = yield* sql<{
      readonly id: string;
    }>`select id from offers where offer = 'email'`;
    const [groups] = yield* sql<{ readonly id: string }>`
      select id from offers where offer = 'schedule'
    `;

    yield* says(telegram, "No thanks, leave my email alone.");
    yield* write(telegram, [
      answers(
        [],
        {},
        [],
        [
          { id: shortId(email?.id ?? ""), answer: "no" },
          { id: shortId(groups?.id ?? ""), answer: "no" },
        ],
      ),
    ]);

    const shown = (yield* asked).at(-1);
    expect(shown).toContain('"about":"the school\'s emails"');
    expect(shown).toContain('"about":"their week"');
    expect(shown).not.toContain("the suite costs");
    expect(shown).not.toContain("who cooks");
    expect(yield* kept).toEqual([
      { about: "the school's emails", answer: "no" },
      { about: "the suite costs", answer: "yes" },
      { about: "their week", answer: null },
      { about: "who cooks", answer: null },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("reads a long message to its end, and the next one on its own", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const long = Array.from({ length: 2000 }, (_, index) => `word${index}`).join(" ");
    const first = yield* says(main, `${long} Mei plays the cello.`);
    const second = yield* says(main, `${long} Mei was born in Leeds.`);

    yield* write(main, [answers([draft(first, "Mei plays the cello.")])]);
    yield* write(main, [answers([draft(second, "Mei was born in Leeds.")])]);

    expect(yield* kept).toMatchObject([
      { text: "Mei plays the cello." },
      { text: "Mei was born in Leeds." },
    ]);
    const [one, two] = yield* asked;
    expect(one).toContain("word1999 Mei plays the cello.");
    expect(one).not.toContain("Leeds");
    expect(two).toContain("word1999 Mei was born in Leeds.");
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("asks once more when an answer can't be right, then keeps what is", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const said = yield* says(main, "Mei likes tea. She moved to Yishun.");
    const wrong = [
      draft(said, "Mei likes tea."),
      draft(999, "Mei lives in Yishun."),
      draft(said, "x".repeat(301)),
      draft(said, "Mei lives in Yishun.", { how: "changed", replaces: ["12345678"] }),
      draft(said, "Mei lives in Yishun.", { true_from: "last week" }),
    ];

    yield* write(main, [
      answers([draft(said, "Mei likes tea."), wrong[1]!], again),
      answers(wrong),
    ]);

    expect((yield* kept).map(({ text }) => text)).toEqual(["Mei likes tea."]);
    const [, second] = yield* asked;
    expect(second?.split("# What's wrong with it\n\n")[1]?.split("\n\n")[0]).toBe(
      [
        'Note 2: "from" can only have ids of messages people sent, not 999.',
        'Note 3: "text" must be 1 to 300 characters. It has 301.',
        'Note 4: "replaces" can only have ids of the older notes, not 12345678.',
        'Note 5: "true_from" and "true_until" must be days like 2027-02-01.',
      ].join("\n"),
    );

    yield* write(main, [answers([draft(said, "Again.")])]);
    expect(yield* asked).toHaveLength(2);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("calls the owner by the name on their latest linked account", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`insert into identities ${sql.insert({
      id: randomUUID(),
      person_id: owner,
      provider: "telegram",
      external_id: "2",
      name: "Daniel",
      created_at: 0,
    })}`;
    yield* says(main, "Hello.");

    yield* write(main, [answers([])]);

    const [message] = yield* asked;
    expect(message).toContain("A private chat between Daniel and Lumkin");
    expect(message).toContain('"from":"Daniel","text":"Hello."');
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("keeps a group's notes to what the group may use", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    yield* saveNote(main, {
      text: "Mei is planning a surprise party.",
      mattersWhen: "planning.",
      messages: [yield* says(main, "Party!")],
    });
    const dinner = yield* saveNote(family, {
      text: "Dinner is at 7.",
      mattersWhen: "planning.",
      messages: [yield* says(family, "Dinner at 7.")],
    });
    yield* write(family, [answers([])]);
    const ana = { authorId: yield* personFor("telegram", "1", "Ana"), authorName: "Ana" };
    const news = yield* says(family, "Make dinner at 8. I'm bringing a cake.", ana);

    yield* write(family, [
      answers([
        draft(news, "Dinner is at 8.", { how: "changed", replaces: [shortId(dinner)] }),
        draft(news, "Ana is bringing a cake to dinner."),
      ]),
    ]);

    expect(yield* kept).toMatchObject([
      { text: "Mei is planning a surprise party.", group: null },
      { text: "Dinner is at 7.", replacedAs: null },
      {
        text: "Ana is bringing a cake to dinner.",
        group: expect.any(String),
        writer: "background",
      },
    ]);
    const all = (yield* asked).join("\n");
    expect(all).toContain("Dinner is at 7.");
    expect(all).not.toContain("surprise party");
    expect(all).toContain("only they can change it");
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live.skipIf(!here)("brings a private note up to date with what's said in a group", () =>
  Effect.gen(function* () {
    const { write, asked } = yield* writer;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const save = Effect.fnUntraced(function* (text: string, by?: object) {
      return yield* saveNote(main, {
        text,
        mattersWhen: "planning the summer.",
        messages: [yield* says(main, text, by)],
      });
    });
    const old = yield* save("Leo's summer camp starts on 2027-06-07.");
    yield* save("The car is due for a service.");
    yield* embedNotes().pipe(Effect.retry(Schedule.spaced("200 millis")));
    const ana = { authorId: yield* personFor("telegram", "1", "Ana"), authorName: "Ana" };
    const update = (noteId: string) => ({
      id: randomUUID(),
      match: { textContains: "# Private notes" },
      reply: [
        {
          type: "object",
          value: {
            notes: [
              {
                shown_by: shortId(noteId),
                how: "changed",
                replaces: [shortId(old)],
                text: "Leo's summer camp starts on 2027-06-14.",
                matters_when: "planning the summer.",
                true_from: null,
                true_until: null,
              },
            ],
          },
        },
      ],
    });
    const camp = (text: string) =>
      Effect.map(
        says(family, text).pipe(
          Effect.flatMap((message) =>
            saveNote(family, { text, mattersWhen: "planning.", messages: [message] }),
          ),
        ),
        update,
      );

    const hers = yield* says(family, "Leo's camp is later I think.", ana);
    const guess = draft(hers, "Ana thinks Leo's summer camp starts later.");
    const byTheOwner = yield* camp("Leo's summer camp now starts on 2027-06-14.");
    yield* write(family, [byTheOwner, answers([guess])]);

    const all = yield* asked;
    const compared = all.find((message) => message.includes("# Private notes")) ?? "";
    expect(compared).toContain("Leo's summer camp starts on 2027-06-07.");
    expect(compared).toContain("Ana thinks Leo's summer camp starts later.");
    expect(compared).not.toContain("The car is due for a service.");
    const [mine] = yield* searchNotes(main, "When does Leo's camp start?", 1);
    expect((yield* kept).filter(({ group }) => group === null)).toMatchObject([
      { text: "Leo's summer camp starts on 2027-06-07.", replacedAs: "changed" },
      { text: "The car is due for a service.", replacedAs: null },
      { text: "Leo's summer camp starts on 2027-06-14.", writer: "background" },
    ]);
    expect(mine?.text).toContain("2027-06-14");
    expect(yield* searchNotes(family, "When does Leo's camp start?", 9)).toHaveLength(2);
  }).pipe(Effect.scoped, Effect.provide(WithTheModel)),
);
