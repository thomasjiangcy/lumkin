import { Clock, Duration, Effect } from "effect";
import { SqlClient } from "effect/sql";

import { ask } from "#model/ask.ts";
import { ownerName } from "#people.ts";
import { ownersZone } from "#settings.ts";
import { AllCombined, checkCombined, combiningInstructions, combiningMessage } from "./combined.ts";
import { dayOf } from "./day.ts";
import type { Note } from "./found.ts";
import { lastNight } from "./night.ts";
import { storeNote, visibleTo } from "./notes.ts";
import { withOrigins } from "./origins.ts";

const mostTogether = 200;
const daysBetween = 7;

export const notesToCombine = Effect.fn("notes.toCombine")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const night = lastNight(yield* Clock.currentTimeMillis, yield* ownersZone);
  const [lately] = yield* sql`
    select 1 from notes_read_together
    where read_at >= ${night - Duration.toMillis(Duration.days(daysBetween - 1))} limit 1
  `;

  if (lately !== undefined) {
    return [];
  }
  const unread = yield* sql<{ readonly id: string }>`
    select id from notes where created_at < ${night}
      and id not in (select note_id from notes_read_together)
      and id not in (select note_id from note_replacements)
  `;

  if (unread.length === 0) {
    return [];
  }
  const newest = (yield* visibleTo(null, "all"))
    .flatMap(({ note, replaced }) => (note.ended || replaced ? [] : [note]))
    .slice(0, mostTogether);

  return newest.some((note) => unread.some(({ id }) => id === note.id)) ? newest.toReversed() : [];
});

export const setReadTogether = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* Effect.forEach(
    ids,
    (id) => sql`
      insert into notes_read_together ${sql.insert({ note_id: id, read_at: now })}
      on conflict (note_id) do update set read_at = excluded.read_at
    `,
    { discard: true },
  );
});

export const combineNotes = Effect.fn("notes.combine")(function* (
  threadId: string,
  given: ReadonlyArray<Note>,
) {
  const sql = yield* SqlClient.SqlClient;
  const today = dayOf(yield* Clock.currentTimeMillis, yield* ownersZone);
  const read = new Set(
    (yield* sql<{ readonly id: string }>`select note_id as id from notes_read_together`).map(
      ({ id }) => id,
    ),
  );
  const unread = new Set(given.flatMap(({ id }) => (read.has(id) ? [] : [id])));
  const notes = yield* withOrigins(threadId, given);
  const answer = yield* ask(
    "notes",
    combiningInstructions,
    combiningMessage((yield* ownerName()) ?? "The owner", today, notes, unread),
    AllCombined,
  );
  const combined = checkCombined(answer.notes, notes, unread);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const made = yield* Effect.forEach(combined, ({ note, group, events }) =>
        storeNote(note, { group, events, replaces: [], writer: "background" }),
      );

      yield* setReadTogether([...given.map(({ id }) => id), ...made]);
    }),
  );
  yield* Effect.annotateCurrentSpan({
    "notes.compared": notes.length,
    "notes.written": combined.length,
    "notes.dropped": answer.notes.length - combined.length,
  });
});
