import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { threadFor } from "#external/threads.ts";
import { combineNotes, notesToCombine } from "#notes/combine.ts";
import type { Combined } from "#notes/combined.ts";
import { visibleTo } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import { toListeners } from "#updates.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { main, NewDatabase } from "./new-database.ts";
import { save } from "./saved-notes.ts";

const Services = WithoutModel.pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const note = (
  text: string,
  from: ReadonlyArray<string>,
  more: Partial<Combined> = {},
): Combined => ({
  from: from.map(shortId),
  text,
  matters_when: "planning.",
  true_from: null,
  true_until: null,
  ...more,
});

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.String })) }),
    ),
  }),
);

const combining = Effect.gen(function* () {
  const { url } = yield* startEmulator([]);

  return {
    combine: (notes: ReadonlyArray<Combined>) =>
      Effect.gen(function* () {
        const all = (yield* visibleTo(null, "all")).map((one) => one.note).toReversed();
        yield* setRules(url, [
          { id: randomUUID(), match: {}, reply: [{ type: "object", value: { notes } }] },
        ]);
        yield* combineNotes(main, all).pipe(Effect.provide(emulatedModel(url)));
      }),
    asked: Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked)).pipe(
      Effect.map((all) => all.map(({ messages }) => messages.at(-1)?.parts[0]?.text ?? "")),
    ),
  };
});

const kept = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql`
    select text, true_until as until, group_id as "group",
      (select count(*) from note_messages where note_id = notes.id) as messages
    from notes left join note_access on note_access.note_id = notes.id
    where notes.id not in (select note_id from note_replacements)
    order by notes.rowid
  `;
});

const daysAgo = (days: number) =>
  Effect.map(Clock.currentTimeMillis, (now) => now - Duration.toMillis(Duration.days(days)));

const made = Effect.fnUntraced(function* (text: string, days: number, until: string | null = null) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into notes ${sql.insert({
    id: randomUUID(),
    text,
    writer: "reply",
    true_until: until,
    created_at: yield* daysAgo(days),
  })}`;
});

const readAgo = Effect.fnUntraced(function* (days: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update notes_read_together set read_at = ${yield* daysAgo(days)}`;
});

it.live("adds what notes show together, and keeps it private if any of them is", () =>
  Effect.gen(function* () {
    const { combine, asked } = yield* combining;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const pottery = yield* save(main, "Mei goes to a pottery class.");
    const birds = yield* save(family, "Mei painted the birds on the wall.");
    const cards = yield* save(family, "Mei makes the birthday cards.");

    yield* combine([
      note("Mei loves making things by hand.", [pottery, birds]),
      note("Mei makes things for the family.", [birds, cards], { true_until: "2999-01-01" }),
    ]);

    const old = { group: null, until: null, messages: 1 };
    const group: unknown = expect.any(String);
    expect(yield* kept).toEqual([
      { ...old, text: "Mei goes to a pottery class." },
      { ...old, text: "Mei painted the birds on the wall.", group },
      { ...old, text: "Mei makes the birthday cards.", group },
      { ...old, text: "Mei loves making things by hand.", messages: 2 },
      { text: "Mei makes things for the family.", group, until: "2999-01-01", messages: 2 },
    ]);

    yield* save(main, "Mei bought a loom.");
    yield* combine([]);
    const [first, second] = yield* asked;
    expect(first).toMatch(/^Today is \d{4}-\d{2}-\d{2}\.\n/);
    expect(first?.match(/"new":true/g)).toHaveLength(3);
    expect(second?.match(/"new":false/g)).toHaveLength(5);
    expect(second).toMatch(/Mei bought a loom\..*"new":true/);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("leaves out what doesn't rest on several notes and something new", () =>
  Effect.gen(function* () {
    const { combine } = yield* combining;
    const pottery = yield* save(main, "Mei goes to a pottery class.");
    const birds = yield* save(main, "Mei painted the birds on the wall.");
    yield* combine([]);
    const loom = yield* save(main, "Mei bought a loom.");

    yield* combine([
      note("One note.", [loom]),
      note("The same note twice.", [loom, loom]),
      note("Nothing new.", [pottery, birds]),
      note("A note that isn't there.", [loom, birds, randomUUID()]),
      note("x".repeat(301), [loom, birds]),
      note("Not a day.", [loom, birds], { true_until: "next week" }),
      ...["One", "Two", "Three", "Four"].map((text) => note(text, [loom, birds])),
    ]);

    expect((yield* kept).slice(3)).toMatchObject([
      { text: "One" },
      { text: "Two" },
      { text: "Three" },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("reads the notes together once a week, when there's something new", () =>
  Effect.gen(function* () {
    const { combine } = yield* combining;
    const due = Effect.map(notesToCombine(), (notes) => notes.map(({ text }) => text));
    yield* made("Mei makes cards.", 0);
    expect(yield* due).toEqual([]);

    yield* made("Mei goes to a pottery class.", 30);
    expect(yield* due).toEqual(["Mei goes to a pottery class.", "Mei makes cards."]);

    yield* combine([]);
    yield* readAgo(9);
    expect(yield* due).toEqual([]);

    yield* made("Mei bought a loom.", 2);
    yield* made("Mei was in Osaka.", 2, "2020-01-01");
    expect(yield* due).toEqual([
      "Mei goes to a pottery class.",
      "Mei bought a loom.",
      "Mei makes cards.",
    ]);

    yield* readAgo(4);
    expect(yield* due).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);
