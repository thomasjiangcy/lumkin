import { Clock, Duration, Effect, Layer, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ownersZone } from "#automations/automations.ts";
import { similarity } from "#embedding/vectors.ts";
import { ask } from "#model/ask.ts";
import { ownerId, ownerName } from "#people.ts";
import { attempt, waitAfter } from "#thread/quiet.ts";
import { dayOf } from "./day.ts";
import { beforeMattersWhen, closeEnough, storeNote, visibleTo } from "./notes.ts";
import { withSources } from "./sources.ts";
import {
  AllTidied,
  checkEnded,
  checkTidied,
  tidyingInstructions,
  tidyingMessage,
} from "./tidied.ts";
import { embedNotes } from "./vectors.ts";

const hour = 3;
const atOnce = 10;
const mostInANight = 100;
const mostNear = 5;
const daysBetweenChecks = 7;
const looksEvery = Duration.minutes(10);

const lastNight = (now: number, zone: string) => {
  const today = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone).toPlainDate();
  const nightOf = (day: Temporal.PlainDate) =>
    day.toZonedDateTime({ timeZone: zone, plainTime: { hour } }).epochMilliseconds;
  const tonight = nightOf(today);

  return tonight <= now ? tonight : nightOf(today.subtract({ days: 1 }));
};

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

const setChecked = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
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

const mainThread = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Id }),
    execute: () => sql`select id from threads where main = 1`,
  });

  return (yield* find(undefined)).id;
});

const Origin = Schema.Struct({
  noteId: Id,
  group: Schema.NullOr(Id),
  events: Schema.fromJsonString(Schema.Array(Id)),
  byOwner: Schema.BooleanFromBit,
  mattersWhen: Schema.String,
});

const withNearest = Effect.fnUntraced(function* (threadId: string, ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const owner = yield* ownerId();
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
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Origin,
    execute: () => sql`
      select note_messages.note_id as noteId,
        (select group_id from note_access where note_id = note_messages.note_id) as "group",
        json_group_array(event_id) as events,
        max(events.data ->> 'authorId' = ${owner}) as byOwner,
        (select substr(note_words.text, length(notes.text) + length(${beforeMattersWhen}) + 1)
          from note_words join notes on notes.id = note_words.note_id
          where notes.id = note_messages.note_id) as mattersWhen
      from note_messages join events on events.id = event_id
      where note_messages.note_id in (select value from json_each(${JSON.stringify([...chosen])}))
      group by note_messages.note_id
    `,
  });
  const origins = new Map((yield* find(undefined)).map(({ noteId, ...from }) => [noteId, from]));
  const notes = yield* withSources(
    threadId,
    current.flatMap(({ note }) => (chosen.has(note.id) ? [note] : [])),
  );

  return notes.flatMap((note) => {
    const origin = origins.get(note.id);

    return origin === undefined ? [] : [{ ...note, ...origin }];
  });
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

export const tidyNext = Effect.fnUntraced(function* (failed: number) {
  yield* embedNotes().pipe(
    Effect.timeout("10 seconds"),
    Effect.ignore,
    Effect.withTracerEnabled(false),
  );
  const ids = yield* Effect.withTracerEnabled(notesToCheck(), false);

  if (ids.length === 0) {
    return { failed: 0, wait: looksEvery };
  }
  const work = { name: "tidy-notes", does: "tidy notes" };
  const outcome = yield* attempt(
    { ...work, work: (threadId) => tidyNotes(threadId, ids) },
    yield* mainThread,
  );

  switch (outcome) {
    case "no-model":
      return { failed: 0, wait: looksEvery };
    case "no-answer":
      return { failed: failed + 1, wait: waitAfter(failed + 1) };
    case "bad-answer":
      yield* setChecked(ids);
      return { failed: 0, wait: Duration.zero };
    case "done":
      return { failed: 0, wait: Duration.zero };
  }
});

export const TidyNotes = Layer.effectDiscard(
  Effect.gen(function* () {
    let failed = 0;

    for (;;) {
      const next = yield* tidyNext(failed);

      failed = next.failed;
      yield* Effect.sleep(next.wait);
    }
  }).pipe(Effect.forkScoped),
);
