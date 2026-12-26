import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { threadFor } from "#external/threads.ts";
import { saveNote } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import { writeNotes } from "#notes/writer.ts";
import type { Draft } from "#notes/written.ts";
import { personFor } from "#people.ts";
import { toListeners } from "#updates.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { main, NewDatabase, owner } from "./new-database.ts";

const Services = WithoutModel.pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const logged = Effect.fnUntraced(function* (threadId: string, type: string, data: object) {
  const sql = yield* SqlClient.SqlClient;
  const [event] = yield* sql<{ readonly seq: number }>`
    insert into events (id, thread_id, type, data, created_at)
    values (${randomUUID()}, ${threadId}, ${type}, ${JSON.stringify(data)}, 0) returning seq
  `;

  return event?.seq ?? 0;
});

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

const answers = (notes: ReadonlyArray<Draft>, match = {}) => ({
  id: randomUUID(),
  match,
  reply: [{ type: "object", value: { notes, skipped: [] } }],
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
      `{"id":"${shortId(old)}","text":"Mei can't eat prawns.","true_from":null,"true_until":null,"pinned":true}`,
    );
    expect(message).toContain(
      `{"id":${news},"at":"1970-01-01 00:00","from":"The owner","text":"Mei can eat prawns now, just not crab."}`,
    );

    yield* write(main, [answers([draft(trip, "Again.")])]);
    expect(yield* asked).toHaveLength(1);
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
