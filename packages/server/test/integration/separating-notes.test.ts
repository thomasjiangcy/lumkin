import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

import { threadFor } from "#external/threads.ts";
import { seesNote, showNote, stopShowingNote } from "#notes/access.ts";
import { newestOf, pinnedNotes, visibleTo } from "#notes/notes.ts";
import type { Separated } from "#notes/separated.ts";
import { notesToSeparate, separateNotes } from "#notes/separate.ts";
import { shortId } from "#notes/short-id.ts";
import { toListeners } from "#updates.ts";
import { WithoutModel } from "../embedding-model.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { logged } from "./logged.ts";
import { main, NewDatabase, owner } from "./new-database.ts";
import { save } from "./saved-notes.ts";

const Services = WithoutModel.pipe(Layer.provideMerge(Layer.merge(NewDatabase, toListeners)));

const says = (threadId: string, text: string) =>
  logged(threadId, "input", {
    queueId: randomUUID(),
    receivedAt: 0,
    content: [{ type: "text", text }],
    authorId: owner,
  });

const statement = (
  text: string,
  from: ReadonlyArray<number>,
  more: Partial<Separated["statements"][number]> = {},
) => ({
  from,
  text,
  matters_when: "planning.",
  true_from: null,
  true_until: null,
  pinned: false,
  ...more,
});

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.String })) }),
    ),
  }),
);

const current = Effect.map(visibleTo(null, "all"), (all) =>
  all.flatMap(({ note, replaced }) => (replaced ? [] : [note])),
);

const texts = Effect.map(current, (notes) => notes.map(({ text }) => text).toSorted());

const separating = Effect.gen(function* () {
  const { url } = yield* startEmulator([]);

  return {
    separate: (notes: ReadonlyArray<Separated>, from = current) =>
      Effect.gen(function* () {
        yield* setRules(url, [
          { id: randomUUID(), match: {}, reply: [{ type: "object", value: { notes } }] },
        ]);
        yield* separateNotes(main, yield* from).pipe(Effect.provide(emulatedModel(url)));
      }),
    asked: Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked)).pipe(
      Effect.map((all) => all.map(({ messages }) => messages.at(-1)?.parts[0]?.text ?? "")),
    ),
  };
});

it.live("writes a note that holds several things again as one note each, from its messages", () =>
  Effect.gen(function* () {
    const { separate, asked } = yield* separating;
    const sql = yield* SqlClient.SqlClient;
    const married = yield* says(main, "I'm married to Jun, and our son Leo just turned three.");
    const works = yield* says(main, "I work at the library.");
    const old = yield* save(main, "Mei is married to Jun, their son Leo is 3, she's a librarian.", {
      messages: [married, works],
      pinned: true,
    });
    yield* save(main, "The car is blue.");

    yield* separate([
      {
        id: shortId(old),
        statements: [
          statement("Mei is married to Jun.", [married], { pinned: true }),
          statement("Leo turned three in December 2026.", [married]),
          statement("Mei works at the library.", [works]),
        ],
      },
    ]);

    const [message = ""] = yield* asked;
    expect(message.match(/our son Leo just turned three/g)).toHaveLength(1);
    expect(yield* texts).toEqual([
      "Leo turned three in December 2026.",
      "Mei is married to Jun.",
      "Mei works at the library.",
      "The car is blue.",
    ]);
    expect((yield* pinnedNotes(main)).map(({ text }) => text)).toEqual(["Mei is married to Jun."]);
    expect(
      yield* sql`
        select text, group_concat(seq) as messages from notes
        join note_messages on note_id = notes.id join events on events.id = event_id
        where text like 'Mei works%' group by notes.id
      `,
    ).toEqual([{ text: "Mei works at the library.", messages: String(works) }]);

    const job = (yield* current).find(({ text }) => text.startsWith("Mei works"));
    yield* save(main, "Mei works at the museum.", {
      replaces: { notes: [shortId(job?.id ?? "")], why: "changed" },
    });
    expect((yield* newestOf(main, [old])).map(({ text }) => text)).toEqual([
      "Mei works at the museum.",
    ]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("leaves a note alone when the answer can't be right", () =>
  Effect.gen(function* () {
    const { separate } = yield* separating;
    const mine = yield* says(main, "I like tea and hate coffee.");
    const other = yield* says(main, "Don't tell Jun about the party.");
    const tea = yield* save(main, "Mei likes tea and hates coffee.", { messages: [mine] });
    yield* save(main, "Jun mustn't know about the party.", { messages: [other] });
    const before = yield* texts;

    for (const statements of [
      [statement("Mei likes tea.", [mine])],
      [statement("Mei likes tea.", [mine]), statement("There's a party.", [other])],
      [statement("Mei likes tea.", [mine]), statement("Mei hates coffee.", [])],
      [statement("Mei likes tea.", [mine]), statement("x".repeat(301), [mine])],
    ]) {
      yield* separate([{ id: shortId(tea), statements }]);
      expect(yield* texts).toEqual(before);
    }
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

const longAgo = Effect.fnUntraced(function* (id: string, at = 1) {
  const sql = yield* SqlClient.SqlClient;
  const copy = randomUUID();
  yield* sql`insert into notes (id, text, writer, created_at) select ${copy}, text, writer, ${at} from notes where id = ${id}`;
  yield* sql`insert into note_messages select ${copy}, event_id from note_messages where note_id = ${id}`;
  yield* sql`insert into note_words select ${copy}, text from note_words where note_id = ${id}`;
  yield* sql`insert into note_access select ${copy}, group_id, created_at, with_changes from note_access where note_id = ${id}`;

  return copy;
});

const due = Effect.map(notesToSeparate(), (notes) => notes.map(({ id }) => id));

it.live("never mixes groups, and keeps what each group was allowed to use", () =>
  Effect.gen(function* () {
    const { separate, asked } = yield* separating;
    const { threadId: family } = yield* threadFor("telegram", "-100", "shared");
    const message = yield* says(family, "Dinner is at 8 and Ana brings cake.");
    const ours = yield* longAgo(
      yield* save(family, "Dinner is at 8 and Ana brings cake.", { messages: [message] }),
      1,
    );
    const mine = yield* longAgo(yield* save(main, "Mei likes tea and hates coffee."), 3);
    const said = yield* says(main, "Leo is 3 and I am ill with the flu.");
    const allowed = yield* longAgo(
      yield* save(main, "Leo is 3 and Mei is ill.", { messages: [said] }),
      2,
    );
    yield* showNote(allowed, family);

    const first = yield* due;
    expect(first).toHaveLength(1);
    yield* separate(
      [
        {
          id: shortId(ours),
          statements: [
            statement("Dinner is at 8.", [message]),
            statement("Ana brings cake to dinner.", [message]),
          ],
        },
      ],
      notesToSeparate(),
    );

    const dinner = (yield* current).filter(({ text }) => /^(Dinner is at 8\.|Ana)/.test(text));
    expect(dinner).toHaveLength(2);
    for (const { id } of dinner) {
      expect(yield* seesNote(family, id)).toBe(true);
    }
    expect(yield* seesNote(family, mine)).toBe(false);

    yield* separate(
      [
        {
          id: shortId(allowed),
          statements: [statement("Leo is 3.", []), statement("Mei is ill.", [])],
        },
      ],
      notesToSeparate(),
    );
    const sent = (yield* asked).at(-1);
    expect(sent).toContain("Leo is 3 and Mei is ill.");
    expect(sent).not.toContain("with the flu");
    expect(sent).not.toContain("known_to");
    const shown = (yield* current).filter(({ text }) => /^(Leo is 3\.|Mei is ill\.)$/.test(text));
    expect(shown).toHaveLength(2);
    for (const { id } of shown) {
      expect(yield* seesNote(family, id)).toBe(true);
      yield* stopShowingNote(id, family);
      expect(yield* seesNote(family, id)).toBe(false);
    }
    expect(yield* due).toEqual([mine]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("reads each note once, a hundred a night", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = yield* save(main, "The tap is leaking.");
    const now = yield* Clock.currentTimeMillis;
    expect(yield* due).toEqual([]);

    const copies = yield* Effect.forEach(Array.from({ length: 108 }), () => longAgo(id));
    expect(yield* due).toHaveLength(5);

    const read = (from: number, to: number, at: number) =>
      Effect.forEach(
        copies.slice(from, to),
        (copy) => sql`insert into notes_read_alone values (${copy}, ${at})`,
      );
    yield* read(0, 5, now - Duration.toMillis(Duration.days(3)));
    yield* read(5, 102, now);
    expect(yield* due).toHaveLength(3);
    yield* read(102, 105, now);
    expect(yield* due).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);
