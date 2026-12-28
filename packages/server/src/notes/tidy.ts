import { Clock, Duration, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { similarity } from "#embedding/vectors.ts";
import { ask } from "#model/ask.ts";
import { ownerName } from "#people.ts";
import { ownersZone } from "#settings.ts";
import { dayOf } from "./day.ts";
import { lastNight } from "./night.ts";
import { closeEnough, storeNote, visibleTo } from "./notes.ts";
import { withOrigins } from "./origins.ts";
import {
  AllTidied,
  checkEnded,
  checkTidied,
  tidyingInstructions,
  tidyingMessage,
} from "./tidied.ts";

const atOnce = 10;
const mostInANight = 100;
const mostNear = 5;
const daysBetweenChecks = 7;

const currentNotes = Effect.map(visibleTo(null, "all"), (all) =>
  all.flatMap(({ note, replaced, vector }) =>
    note.ended || replaced || vector === undefined ? [] : [{ note, vector }],
  ),
);

export const notesToCheck = Effect.fn("notes.toCheck")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const night = lastNight(yield* Clock.currentTimeMillis, yield* ownersZone);
  const checkedBefore = night - Duration.toMillis(Duration.days(daysBetweenChecks - 1));
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () => sql`
      select notes.id from notes
      left join checked_notes on checked_notes.note_id = notes.id
      where notes.created_at < ${night}
        and coalesce(checked_notes.checked_at, 0) < ${checkedBefore}
        and notes.id not in (select note_id from note_replacements)
      order by checked_notes.checked_at, notes.created_at, notes.id
    `,
  });
  const due = yield* find(undefined);

  if (due.length === 0) {
    return [];
  }
  const [done] = yield* sql<{ readonly count: number }>`
    select count(*) as count from checked_notes where checked_at >= ${night}
  `;
  const current = new Set((yield* currentNotes).map(({ note }) => note.id));

  return due
    .map(({ id }) => id)
    .filter((id) => current.has(id))
    .slice(0, Math.min(atOnce, Math.max(0, mostInANight - (done?.count ?? 0))));
});

export const setChecked = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* Effect.forEach(
    ids,
    (id) => sql`
      insert into checked_notes ${sql.insert({ note_id: id, checked_at: now })}
      on conflict (note_id) do update set checked_at = excluded.checked_at
    `,
    { discard: true },
  );
});

const withNearest = Effect.fnUntraced(function* (threadId: string, ids: ReadonlyArray<string>) {
  const current = yield* currentNotes;
  const chosen = new Set(ids);

  for (const { note, vector } of current.filter(({ note: { id } }) => ids.includes(id))) {
    const near = current
      .filter((other) => other.note.id !== note.id)
      .map((other) => ({ id: other.note.id, score: similarity(vector, other.vector) }))
      .filter(({ score }) => score >= closeEnough)
      .toSorted((one, other) => other.score - one.score)
      .slice(0, mostNear);

    near.forEach(({ id }) => chosen.add(id));
  }
  return yield* withOrigins(
    threadId,
    current.flatMap(({ note }) => (chosen.has(note.id) ? [note] : [])),
  );
});

export const tidyNotes = Effect.fn("notes.tidy")(function* (
  threadId: string,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const today = dayOf(yield* Clock.currentTimeMillis, yield* ownersZone);
  const notes = yield* withNearest(threadId, ids);
  const { notes: tidied, ended } = yield* ask(
    "notes",
    tidyingInstructions,
    tidyingMessage((yield* ownerName()) ?? "The owner", today, notes),
    AllTidied,
  );
  const store = (...stored: Parameters<typeof storeNote>) =>
    storeNote(...stored).pipe(
      sql.withTransaction,
      Effect.as(1),
      Effect.catchTag("NotNoted", () => Effect.succeed(0)),
    );
  const written = yield* sql.withTransaction(
    Effect.gen(function* () {
      let count = 0;
      const left = Effect.map(currentNotes, (current) =>
        notes.filter(({ id }) => current.some(({ note }) => note.id === id)),
      );

      for (const one of tidied) {
        const from = checkTidied(one, yield* left);

        if (from !== undefined) {
          count += yield* store(
            {
              text: one.text,
              mattersWhen: one.matters_when,
              from: one.true_from ?? undefined,
              until: one.true_until ?? undefined,
            },
            { ...from, writer: "background" },
          );
        }
      }
      for (const one of ended) {
        const note = checkEnded(one, yield* left, today);

        if (note !== undefined) {
          count += yield* store(
            {
              text: note.text,
              mattersWhen: note.mattersWhen,
              from: note.from ?? undefined,
              until: one.on,
            },
            {
              events: note.events,
              group: note.group,
              replaces: [{ id: note.id, why: "joined" }],
              writer: "background",
            },
          );
        }
      }
      yield* setChecked(ids);

      return count;
    }),
  );

  yield* Effect.annotateCurrentSpan({
    "notes.checked": ids.length,
    "notes.compared": notes.length,
    "notes.written": written,
    "notes.dropped": tidied.length + ended.length - written,
  });
});
