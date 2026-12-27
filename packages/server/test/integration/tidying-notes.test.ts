import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Layer, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { dataDirectory } from "#data-directory.ts";
import { Embedding } from "#embedding/embedding.ts";
import { threadFor } from "#external/threads.ts";
import { type NewNote, saveNote } from "#notes/notes.ts";
import { shortId } from "#notes/short-id.ts";
import type { AllTidied, Tidied } from "#notes/tidied.ts";
import { notesToCheck, tidyNotes } from "#notes/tidy.ts";
import { embedNotes } from "#notes/vectors.ts";
import { personFor } from "#people.ts";
import { toListeners } from "#updates.ts";
import { here, linkedIn, NotDownloaded } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { main, NewDatabase, owner } from "./new-database.ts";

const Services = Layer.unwrap(
  Effect.gen(function* () {
    yield* linkedIn(yield* dataDirectory);

    return Embedding.layerRetrying("200 millis").pipe(Layer.provide(NotDownloaded));
  }),
).pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const says = Effect.fnUntraced(function* (threadId: string, text: string, by: object) {
  const sql = yield* SqlClient.SqlClient;
  const data = { queueId: randomUUID(), receivedAt: 0, content: [{ type: "text", text }], ...by };
  const [event] = yield* sql<{ readonly seq: number }>`
    insert into events (id, thread_id, type, data, created_at)
    values (${randomUUID()}, ${threadId}, 'input', ${JSON.stringify(data)}, 0) returning seq
  `;

  return event?.seq ?? 0;
});

const save = Effect.fnUntraced(function* (
  threadId: string,
  text: string,
  { by = { authorId: owner }, ...more }: Partial<NewNote> & { readonly by?: object } = {},
) {
  return yield* saveNote(threadId, {
    text,
    mattersWhen: "planning.",
    messages: [yield* says(threadId, text, by)],
    ...more,
  });
});

const embedded = embedNotes().pipe(Effect.retry(Schedule.spaced("200 millis")));

const joined = (id: string) => ({ id: shortId(id), why: "joined" as const, shown_by: null });

const note = (text: string, replaces: Tidied["replaces"], more: Partial<Tidied> = {}): Tidied => ({
  replaces,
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

const tidying = Effect.gen(function* () {
  const { url } = yield* startEmulator([]);

  return {
    tidy: (
      ids: ReadonlyArray<string>,
      notes: ReadonlyArray<Tidied>,
      ended: AllTidied["ended"] = [],
    ) =>
      Effect.gen(function* () {
        yield* embedded;
        yield* setRules(url, [
          { id: randomUUID(), match: {}, reply: [{ type: "object", value: { notes, ended } }] },
        ]);
        yield* tidyNotes(main, ids).pipe(Effect.provide(emulatedModel(url)));
      }),
    asked: Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked)).pipe(
      Effect.map((all) => all.map(({ messages }) => messages.at(-1)?.parts[0]?.text ?? "")),
    ),
  };
});

const kept = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql`
    select text, true_until as until, group_id as "group", why as replacedAs,
      (select count(*) from note_messages where note_id = notes.id) as messages,
      exists (select 1 from pinned_notes where note_id = notes.id) as pinned
    from notes left join note_access on note_access.note_id = notes.id
    left join note_replacements on note_replacements.note_id = notes.id
    order by notes.rowid
  `;
});

it.live.skipIf(!here)("joins, corrects and ends notes, next to the ones closest to them", () =>
  Effect.gen(function* () {
    const { tidy, asked } = yield* tidying;
    const tap = yield* save(main, "The kitchen tap is leaking.", { pinned: true });
    const same = yield* save(main, "The tap in the kitchen leaks and needs a plumber.");
    const early = yield* save(main, "Leo's swimming class is on Mondays.");
    const late = yield* save(main, "Leo's swimming class is on Thursdays.");
    const party = yield* save(main, "Mei has a birthday party on 3 January 2020.");
    yield* save(main, "The car is blue.");

    yield* tidy(
      [tap, early, party],
      [
        note("The kitchen tap leaks and needs a plumber.", [joined(tap), joined(same)]),
        note("Leo's swimming class is on Thursdays, not Mondays anymore.", [
          { id: shortId(early), why: "changed", shown_by: shortId(late) },
          joined(late),
        ]),
      ],
      [{ id: shortId(party), on: "2020-01-03" }],
    );

    const old = { group: null, until: null, messages: 1, pinned: 0 };
    expect(yield* kept).toEqual([
      { ...old, text: "The kitchen tap is leaking.", replacedAs: "joined", pinned: 1 },
      {
        ...old,
        text: "The tap in the kitchen leaks and needs a plumber.",
        replacedAs: "joined",
      },
      { ...old, text: "Leo's swimming class is on Mondays.", replacedAs: "changed" },
      { ...old, text: "Leo's swimming class is on Thursdays.", replacedAs: "joined" },
      { ...old, text: "Mei has a birthday party on 3 January 2020.", replacedAs: "joined" },
      { ...old, text: "The car is blue.", replacedAs: null },
      {
        ...old,
        text: "The kitchen tap leaks and needs a plumber.",
        replacedAs: null,
        messages: 2,
        pinned: 1,
      },
      {
        ...old,
        text: "Leo's swimming class is on Thursdays, not Mondays anymore.",
        replacedAs: null,
        messages: 2,
      },
      {
        ...old,
        text: "Mei has a birthday party on 3 January 2020.",
        until: "2020-01-03",
        replacedAs: null,
      },
    ]);
    const [message] = yield* asked;
    expect(message).toMatch(/^Today is \d{4}-\d{2}-\d{2}\.\n/);
    expect(message).toContain("The tap in the kitchen leaks");
    expect(message).not.toContain("The car is blue.");
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live.skipIf(!here)("leaves a note alone when the answer can't be right", () =>
  Effect.gen(function* () {
    const { tidy } = yield* tidying;
    const tap = yield* save(main, "The kitchen tap is leaking.");
    const same = yield* save(main, "The tap in the kitchen leaks.");
    const party = yield* save(main, "Mei has a party soon.", { until: "2999-01-03" });
    const moved = yield* save(main, "Mei lives in Yishun.", { from: "2021-01-01" });
    const text = "The kitchen tap leaks.";

    yield* tidy(
      [tap, party],
      [
        note(text, []),
        note(text, [joined(tap)]),
        note(text, [joined(tap)], { true_until: "2020-01-01" }),
        note(text, [joined(tap), joined(tap)]),
        note(text, [joined(tap), joined(randomUUID())]),
        note(text, [{ id: shortId(tap), why: "changed", shown_by: null }]),
        note(text, [{ id: shortId(tap), why: "wrong", shown_by: shortId(tap) }]),
        note("x".repeat(301), [joined(tap), joined(same)]),
        note(text, [joined(tap), joined(same)], { true_from: "last week" }),
      ],
      [
        { id: shortId(tap), on: "2999-01-01" },
        { id: shortId(tap), on: "last week" },
        { id: shortId(party), on: "2020-01-01" },
        { id: shortId(moved), on: "2020-01-01" },
        { id: shortId(randomUUID()), on: "2020-01-01" },
      ],
    );
    expect(yield* kept).toHaveLength(4);

    yield* tidy(
      [tap],
      [note(text, [joined(tap), joined(same)]), note("Said twice.", [joined(tap), joined(same)])],
    );
    expect((yield* kept).slice(4)).toMatchObject([{ text }]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live.skipIf(!here)("keeps private notes private, and what the owner said theirs to change", () =>
  Effect.gen(function* () {
    const { tidy } = yield* tidying;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const ana = { authorId: yield* personFor("telegram", "1", "Ana"), authorName: "Ana" };
    const mine = yield* save(main, "Dinner on Friday is at 7.");
    const ours = yield* save(family, "Dinner this Friday is at 8.");
    const hers = yield* save(family, "Ana says dinner on Friday is at 9.", { by: ana });
    const text = "Dinner on Friday is at 8, not 7.";

    yield* tidy(
      [mine],
      [
        note("Dinner on Friday is at 7 or 8.", [joined(mine), joined(ours)]),
        note("Dinner on Friday is at 9.", [
          { id: shortId(ours), why: "changed", shown_by: shortId(hers) },
        ]),
        note(text, [{ id: shortId(mine), why: "changed", shown_by: shortId(ours) }]),
        note("Dinner on Friday is at 8. Ana thinks it's at 9.", [joined(ours), joined(hers)]),
      ],
    );

    const group: unknown = expect.any(String);
    expect(yield* kept).toMatchObject([
      { text: "Dinner on Friday is at 7.", group: null, replacedAs: "changed" },
      { text: "Dinner this Friday is at 8.", group, replacedAs: "joined" },
      { text: "Ana says dinner on Friday is at 9.", group, replacedAs: "joined" },
      { text, group: null, replacedAs: null },
      { text: "Dinner on Friday is at 8. Ana thinks it's at 9.", group, replacedAs: null },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live.skipIf(!here)("checks new notes the next night, then once a week", () =>
  Effect.gen(function* () {
    const { tidy } = yield* tidying;
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const ago = (days: number) => now - Duration.toMillis(Duration.days(days));
    const texts = ["The tap is leaking.", "Leo swims on Mondays.", "The car is blue."];
    const [tap = "", swims = "", car = ""] = yield* Effect.forEach(texts, (text) =>
      save(main, text),
    );
    yield* save(main, "Mei was in Osaka.", { until: "2020-01-01" });
    yield* embedded;
    expect(yield* notesToCheck()).toEqual([]);

    const madeAgo = (id: string, days: number) =>
      Effect.gen(function* () {
        const copy = randomUUID();
        yield* sql`
          insert into notes (id, text, writer, created_at)
          select ${copy}, text, writer, ${ago(days)} from notes where id = ${id}
        `;
        yield* sql`insert into note_messages select ${copy}, event_id from note_messages where note_id = ${id}`;
        yield* sql`insert into note_words select ${copy}, text from note_words where note_id = ${id}`;
        yield* sql`insert into note_vectors select ${copy}, model, vector from note_vectors where note_id = ${id}`;

        return copy;
      });
    const checkedAgo = (id: string, days: number) =>
      sql`insert into checked_notes ${sql.insert({ note_id: id, checked_at: ago(days) })}`;
    const never = yield* madeAgo(tap, 2);
    const lately = yield* madeAgo(swims, 20);
    const long = yield* madeAgo(car, 20);
    yield* checkedAgo(lately, 4);
    yield* checkedAgo(long, 9);

    expect(yield* notesToCheck()).toEqual([never, long]);
    yield* tidy([never, long], []);
    expect(yield* notesToCheck()).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live.skipIf(!here)("stops after a hundred notes in a night", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = yield* save(main, "The tap is leaking.");
    const now = yield* Clock.currentTimeMillis;
    yield* embedded;
    const copies = Array.from({ length: 108 }, () => randomUUID());
    yield* Effect.forEach(copies, (copy) =>
      Effect.gen(function* () {
        yield* sql`insert into notes (id, text, writer, created_at) values (${copy}, 'Tap', 'reply', 1)`;
        yield* sql`insert into note_vectors select ${copy}, model, vector from note_vectors where note_id = ${id}`;
      }),
    );
    expect(yield* notesToCheck()).toHaveLength(10);

    yield* Effect.forEach(
      copies.slice(0, 96),
      (copy) => sql`insert into checked_notes values (${copy}, ${now})`,
    );
    expect(yield* notesToCheck()).toHaveLength(4);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);
