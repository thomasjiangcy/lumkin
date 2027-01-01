import { Clock, Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ask } from "#model/ask.ts";
import { ownerName } from "#people.ts";
import { ownersZone } from "#settings.ts";
import { linesIn } from "#thread/chat.ts";
import { Event } from "#thread/events.ts";
import { isDeleted } from "#thread/states.ts";
import type { Note } from "./found.ts";
import { lastNight } from "./night.ts";
import { pinnedNotes, storeNote, visibleTo } from "./notes.ts";
import { withOrigins } from "./origins.ts";
import {
  AllSeparated,
  checkSeparated,
  separatingInstructions,
  separatingMessage,
} from "./separated.ts";

const atOnce = 5;
const mostInANight = 100;

const currentNotes = Effect.map(visibleTo(null, "all"), (all) =>
  all.flatMap(({ note, replaced }) => (note.ended || replaced ? [] : [note])),
);

export const notesToSeparate = Effect.fn("notes.toSeparate")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const night = lastNight(yield* Clock.currentTimeMillis, yield* ownersZone);
  const unread = yield* sql<{ readonly id: string; readonly knownTo: string }>`
    select id, (select json_group_array(group_id || ' ' || with_changes order by group_id) from note_access
      where note_id = notes.id) as knownTo
    from notes where created_at < ${night}
      and id not in (select note_id from notes_read_alone)
      and id in (select note_id from note_messages)
    order by created_at, id
  `;

  if (unread.length === 0) {
    return [];
  }
  const [done] = yield* sql<{ readonly count: number }>`
    select count(*) as count from notes_read_alone
    join notes on notes.id = note_id where read_at >= ${night} and created_at < ${night}
  `;
  const current = new Map((yield* currentNotes).map((note) => [note.id, note]));
  const due = unread.flatMap(({ id, knownTo }) => {
    const note = current.get(id);

    return note === undefined ? [] : [{ note, knownTo }];
  });

  return due
    .filter(({ knownTo }) => knownTo === due[0]?.knownTo)
    .map(({ note }) => note)
    .slice(0, Math.min(atOnce, Math.max(0, mostInANight - (done?.count ?? 0))));
});

export const setReadAlone = Effect.fnUntraced(function* (ids: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  yield* Effect.forEach(
    ids,
    (id) => sql`
      insert into notes_read_alone ${sql.insert({ note_id: id, read_at: now })}
      on conflict (note_id) do nothing
    `,
    { discard: true },
  );
});

const withMessages = Effect.fnUntraced(function* (
  threadId: string,
  owner: string,
  given: ReadonlyArray<Note>,
) {
  const sql = yield* SqlClient.SqlClient;
  const notes = yield* withOrigins(threadId, given);
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Event,
    execute: (ids) => sql`
      select id, seq, thread_id as threadId, type, data, created_at as createdAt from events
      where id in (select value from json_each(${JSON.stringify(ids)}))
        and not ${sql.literal(isDeleted("events"))}
      order by seq
    `,
  });
  const access = yield* sql<{
    readonly id: string;
    readonly group: string;
    readonly allowed: number;
  }>`
    select note_id as id, group_id as "group", with_changes as allowed from note_access
    where note_id in (select value from json_each(${JSON.stringify(notes.map(({ id }) => id))}))
  `;
  const events = yield* find([...new Set(notes.flatMap((note) => note.events))]);
  const pinned = new Set((yield* pinnedNotes(threadId)).map(({ id }) => id));

  return notes.map((note) => {
    const sources = events.filter(({ id }) => note.events.includes(id));
    const knownTo = access.filter(({ id }) => id === note.id);

    return {
      ...note,
      home: knownTo.find(({ allowed }) => allowed === 0)?.group ?? null,
      pinned: pinned.has(note.id),
      sources,
      messages: knownTo.some(({ allowed }) => allowed === 1) ? [] : linesIn(sources, owner),
    };
  });
});

export const separateNotes = Effect.fn("notes.separate")(function* (
  threadId: string,
  given: ReadonlyArray<Note>,
) {
  const sql = yield* SqlClient.SqlClient;
  const owner = (yield* ownerName()) ?? "The owner";
  const notes = yield* withMessages(threadId, owner, given);
  const answer = yield* ask(
    "notes",
    separatingInstructions,
    separatingMessage(owner, yield* ownersZone, notes),
    AllSeparated,
  );

  const store = Effect.fnUntraced(function* ({
    note,
    statements,
  }: NonNullable<ReturnType<typeof checkSeparated<(typeof notes)[number]>>>) {
    const written: Array<string> = [];

    for (const statement of statements) {
      const id = yield* storeNote(
        {
          text: statement.text,
          mattersWhen: statement.matters_when,
          from: statement.true_from ?? undefined,
          until: statement.true_until ?? undefined,
          pinned: note.pinned && statement.pinned,
        },
        {
          events: note.sources.flatMap(({ id, seq }) =>
            statement.from.length === 0 || statement.from.includes(seq) ? [id] : [],
          ),
          group: note.home,
          replaces: [{ id: note.id, why: "joined" }],
          alongside: written,
          writer: "background",
        },
      );

      written.push(id);
    }
    yield* setReadAlone(written);
  });

  const separated = yield* sql.withTransaction(
    Effect.gen(function* () {
      const current = new Set((yield* currentNotes).map(({ id }) => id));
      const left = notes.filter(({ id }) => current.has(id));
      let count = 0;

      for (const one of answer.notes) {
        const right = checkSeparated(one, left);

        if (right !== undefined && left.includes(right.note)) {
          left.splice(left.indexOf(right.note), 1);
          yield* sql.withTransaction(store(right)).pipe(
            Effect.tap(() => Effect.sync(() => (count += 1))),
            Effect.catchTag("NotNoted", () => Effect.void),
          );
        }
      }
      yield* setReadAlone(given.map(({ id }) => id));

      return count;
    }),
  );

  yield* Effect.annotateCurrentSpan({
    "notes.read": notes.length,
    "notes.separated": separated,
    "notes.dropped": answer.notes.length - separated,
  });
});
