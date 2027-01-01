import { randomUUID } from "node:crypto";

import { Clock, Data, type Duration, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { Embedding } from "#embedding/embedding.ts";
import { modelName } from "#embedding/model.ts";
import { similarity } from "#embedding/vectors.ts";
import { ownerId } from "#people.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import { isDeleted } from "#thread/states.ts";
import { ownersZone } from "#settings.ts";
import { dayOf } from "./day.ts";
import type { Note } from "./found.ts";
import { withSources } from "./sources.ts";
import { embedNotes } from "./vectors.ts";

export class NotNoted extends Data.TaggedError("NotNoted")<{ readonly why: string }> {}

export type NewNote = {
  readonly text: string;
  readonly mattersWhen: string;
  readonly messages: ReadonlyArray<number>;
  readonly from?: string | undefined;
  readonly until?: string | undefined;
  readonly replaces?:
    | { readonly notes: ReadonlyArray<string>; readonly why: "changed" | "wrong" | "joined" }
    | undefined;
  readonly pinned?: boolean | undefined;
};

const mostPinned = 40;
export const beforeMattersWhen = "\nMatters when ";

const Visible = Schema.Struct({
  id: Id,
  text: Schema.String,
  from: Schema.NullOr(Schema.String),
  until: Schema.NullOr(Schema.String),
  replacedFrom: Schema.NullOr(Schema.String),
  replacedAt: Schema.NullOr(Schema.Int),
  vector: Schema.NullOr(Schema.Uint8Array),
});

const isTakenBack = (note: string) => `(
  exists (select 1 from note_messages where note_id = ${note})
  and not exists (select 1 from note_messages join events on events.id = event_id
    where note_id = ${note} and not ${isDeleted("events")})
)`;

export const visibleTo = Effect.fnUntraced(function* (
  group: string | null,
  which: "all" | "pinned",
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownersZone;
  const today = dayOf(yield* Clock.currentTimeMillis, zone);
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Visible,
    execute: () => sql`
      select
        notes.id, notes.text, notes.true_from as "from", notes.true_until as until,
        newer.true_from as replacedFrom, newer.created_at as replacedAt, note_vectors.vector
      from notes
      left join note_replacements on note_replacements.note_id = notes.id
        and not ${sql.literal(isTakenBack("note_replacements.by_note_id"))}
      left join notes as newer on newer.id = note_replacements.by_note_id
      left join note_vectors
        on note_vectors.note_id = notes.id and note_vectors.model = ${modelName}
      where (note_replacements.why is null or note_replacements.why = 'changed')
      and not ${sql.literal(isTakenBack("notes.id"))}
      and (${group} is null or (
        notes.id in (select note_id from note_access where group_id = ${group})
        and (newer.id is null or newer.id in (
          select note_id from note_access where group_id = ${group}
        ))
      ))
      and (${which} = 'all' or notes.id in (select note_id from pinned_notes))
      order by notes.created_at desc, notes.id
    `,
  });

  return (yield* find(undefined)).map(({ replacedFrom, replacedAt, vector, until, ...note }) => {
    const replaced = replacedAt === null ? null : (replacedFrom ?? dayOf(replacedAt, zone));

    return {
      note: {
        ...note,
        until: replaced !== null && (until === null || replaced < until) ? replaced : until,
        ended: (until !== null && until < today) || (replaced !== null && replaced <= today),
      } satisfies Note,
      replaced: replaced !== null,
      vector: vector === null ? undefined : new Float32Array(vector.slice().buffer),
    };
  });
});

const visibleIn = Effect.fnUntraced(function* (threadId: string, which: "all" | "pinned" = "all") {
  return yield* visibleTo(Option.getOrNull(yield* groupWorkspaceOf(threadId)), which);
});

export const pinnedNotes = Effect.fn("notes.pinned")(function* (threadId: string) {
  return (yield* visibleIn(threadId, "pinned"))
    .map(({ note }) => note)
    .filter(({ ended }) => !ended);
});

const byWords = Effect.fnUntraced(function* (query: string) {
  const sql = yield* SqlClient.SqlClient;
  const words = query.match(/[\p{L}\p{N}]+/gu) ?? [];

  if (words.length === 0) {
    return [];
  }
  const rows = yield* sql<{ readonly noteId: string }>`
    select note_id as noteId from note_words
    where note_words match ${words.map((word) => `"${word}"`).join(" OR ")} order by rank
  `;

  return rows.map(({ noteId }) => noteId);
});

type Closest = {
  readonly by: "meaning" | "words";
  readonly closest: ReadonlyArray<{ readonly note: Note; readonly score?: number }>;
};

const found = (by: Closest["by"], closest: Closest["closest"]): Closest => ({ by, closest });

export const closestNotes = Effect.fn("notes.closest")(function* (
  threadId: string,
  query: string,
  wait: Duration.Input,
) {
  const visible = yield* visibleIn(threadId);

  if (visible.length === 0 || query.trim() === "") {
    return found("meaning", []);
  }
  const { embed } = yield* Embedding;
  const [asked] = yield* embed([query]).pipe(
    Effect.timeout(wait),
    Effect.orElseSucceed(() => []),
  );

  if (asked !== undefined) {
    return found(
      "meaning",
      visible
        .flatMap(({ note, vector }) =>
          vector === undefined ? [] : [{ note, score: similarity(asked, vector) }],
        )
        .toSorted((one, other) => other.score - one.score),
    );
  }
  const notes = new Map(visible.map(({ note }) => [note.id, note]));

  return found(
    "words",
    (yield* byWords(query)).flatMap((id) => {
      const note = notes.get(id);

      return note === undefined ? [] : [{ note }];
    }),
  );
});

export const searchNotes = Effect.fn("notes.search")(function* (
  threadId: string,
  query: string,
  most: number,
) {
  yield* embedNotes().pipe(Effect.timeout("5 seconds"), Effect.ignore);
  const { closest } = yield* closestNotes(threadId, query, "5 seconds");

  return yield* withSources(
    threadId,
    closest.slice(0, most).map(({ note }) => note),
  );
});

const perMessage = 6;
const mostRelated = 15;

export const relatedNotes = Effect.fn("notes.related")(function* (
  threadId: string,
  messages: ReadonlyArray<string>,
  given: ReadonlyArray<string>,
) {
  yield* embedNotes().pipe(Effect.timeout("10 seconds"), Effect.ignore);

  const pinned = new Set((yield* pinnedNotes(threadId)).map(({ id }) => id));
  const current = new Map(
    (yield* visibleIn(threadId)).flatMap(({ note, replaced }) =>
      note.ended || replaced ? [] : [[note.id, note]],
    ),
  );
  const scores = new Map<string, number>();

  for (const message of messages) {
    const { closest } = yield* closestNotes(threadId, message, "10 seconds");
    const near = closest.filter(({ note }) => current.has(note.id)).slice(0, perMessage);

    for (const [index, { note, score = 1 / (index + 1) }] of near.entries()) {
      scores.set(note.id, Math.max(score, scores.get(note.id) ?? 0));
    }
  }
  const related = [...scores]
    .toSorted(([, one], [, other]) => other - one)
    .slice(0, mostRelated)
    .map(([id]) => id);

  return yield* withSources(
    threadId,
    [...new Set([...related, ...pinned, ...given])].flatMap((id) => {
      const note = current.get(id);

      return note === undefined ? [] : [{ ...note, pinned: pinned.has(id) }];
    }),
  );
});

export const closeEnough = 0.6;

export const comparedWithPrivate = Effect.fn("notes.comparedWithPrivate")(function* (
  threadId: string,
  messages: ReadonlyArray<number>,
) {
  const sql = yield* SqlClient.SqlClient;
  const sources = yield* sql<{ readonly noteId: string; readonly message: number }>`
    select note_id as noteId, events.seq as message from note_messages
    join events on events.id = event_id where events.seq in ${sql.in(messages)}
    and note_id in (select note_id from note_access)
  `;
  const shared = new Set(
    (yield* sql<{ readonly id: string }>`select note_id as id from note_access`).map(
      ({ id }) => id,
    ),
  );
  const all = yield* visibleTo(null, "all");
  const current = all.filter(({ note, replaced }) => !replaced && !note.ended);
  const fresh = current.filter(({ note }) => sources.some(({ noteId }) => noteId === note.id));
  const scoreOf = (vector: Float32Array) =>
    Math.max(...fresh.map((one) => (one.vector ? similarity(one.vector, vector) : 0)));

  return {
    fresh: yield* withSources(
      threadId,
      fresh.map(({ note }) => ({
        ...note,
        messages: sources.flatMap(({ noteId, message }) => (noteId === note.id ? [message] : [])),
      })),
    ),
    privateNotes: yield* withSources(
      threadId,
      current
        .flatMap(({ note, vector }) =>
          vector === undefined || shared.has(note.id) ? [] : [{ note, score: scoreOf(vector) }],
        )
        .filter(({ score }) => score >= closeEnough)
        .toSorted((one, other) => other.score - one.score)
        .slice(0, mostRelated)
        .map(({ note }) => note),
    ),
  };
});

export const toldBy = Effect.fn("notes.toldBy")(function* (messages: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ readonly id: string }>`
    select note_id as id from note_messages
    left join json_each(${JSON.stringify(messages)}) as here on here.value = event_id
    group by note_id having count(*) = count(here.value)
  `;

  return found.map(({ id }) => id);
});

export const newestOf = Effect.fn("notes.newestOf")(function* (
  threadId: string,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const replaced = yield* sql<{ readonly old: string; readonly newest: string }>`
    with recursive later (old, newest, untrue) as (
      select note_id, by_note_id, why <> 'joined' from note_replacements
      where note_id in (select value from json_each(${JSON.stringify(ids)}))
      union all
      select later.old, by_note_id, untrue or why <> 'joined' from later
      join note_replacements on note_id = later.newest
    )
    select old, newest from later
    where untrue and newest not in (select note_id from note_replacements)
  `;

  if (replaced.length === 0) {
    return [];
  }

  return (yield* visibleIn(threadId)).flatMap(({ note }) => {
    const replaces = replaced.flatMap(({ old, newest }) => (newest === note.id ? [old] : []));

    return replaces.length === 0 ? [] : [{ ...note, replaces }];
  });
});

const Source = Schema.Struct({
  id: Id,
  authorId: Id,
  automationId: Schema.NullOr(Id),
});

const sourcesIn = Effect.fnUntraced(function* (threadId: string, messages: ReadonlyArray<number>) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Source,
    execute: () => sql`
      select id, data ->> 'authorId' as authorId, data ->> 'automationId' as automationId
      from events where type = 'input' and seq in ${sql.in(messages)} and thread_id in (
        select ${threadId}
        union all
        select parent.thread_id from threads
        join events as parent on parent.id = threads.parent_event_id
        where threads.id = ${threadId}
      )
    `,
  });
  const found = yield* find(undefined);

  if (
    found.length < new Set(messages).size ||
    found.some(({ automationId }) => automationId !== null)
  ) {
    return yield* new NotNoted({
      why: "Give the ids of messages people sent in this thread, from their message tags.",
    });
  }

  return found;
});

const checkReplaced = Effect.fnUntraced(function* (
  group: string | null,
  { notes: replaced, why }: NonNullable<NewNote["replaces"]>,
  byOwner: boolean,
  owner: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const visible = yield* visibleTo(group, "all");
  const ids = new Set<string>();

  for (const given of replaced) {
    const [old, another] = visible.filter(({ note }) => note.id.startsWith(given));

    if (old === undefined) {
      return yield* new NotNoted({
        why: `There's no note ${given}. Look it up with notes__search.`,
      });
    }
    if (another !== undefined) {
      return yield* new NotNoted({
        why: `More than one note has the id ${given}, so it can't be replaced. Save this as a note of its own.`,
      });
    }
    const { id } = old.note;

    if (old.replaced) {
      return yield* new NotNoted({ why: `Note ${given} has already been replaced.` });
    }
    const [owners] = yield* sql`
      select 1 from note_messages join events on events.id = note_messages.event_id
      where note_messages.note_id = ${id} and events.data ->> 'authorId' = ${owner}
    `;

    if (owners !== undefined && !byOwner) {
      return yield* new NotNoted({
        why: `Note ${given} is something the owner said, so only they can change it. Save what this person said as a note of its own, saying who said it.`,
      });
    }
    const [elsewhere] = yield* sql`
      select 1 from note_access where note_id = ${id} and group_id is not ${group}
    `;

    if (elsewhere !== undefined && why === "joined") {
      return yield* new NotNoted({
        why: `Note ${given} is also used in a group that wouldn't see the new one. Save only what's new, as a note of its own.`,
      });
    }
    ids.add(id);
  }

  return [...ids];
});

const pin = Effect.fnUntraced(function* (id: string, createdAt: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into pinned_notes ${sql.insert({ note_id: id, created_at: createdAt })}`;
  const pinned = (yield* visibleTo(null, "pinned")).filter(({ note }) => !note.ended);

  if (pinned.length > mostPinned) {
    return yield* new NotNoted({
      why: `${mostPinned} notes are pinned already, and that's the most there can be. Save this one with pinned false, or have it replace one of them.`,
    });
  }
});

type Replaced = { readonly id: string; readonly why: "changed" | "wrong" | "joined" };

export const storeNote = Effect.fnUntraced(function* (
  note: Omit<NewNote, "messages" | "replaces">,
  from: {
    readonly events: ReadonlyArray<string>;
    readonly group: string | null;
    readonly replaces: ReadonlyArray<Replaced>;
    readonly alongside?: ReadonlyArray<string>;
    readonly writer: "reply" | "background";
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const id = randomUUID();

  yield* sql`insert into notes ${sql.insert({
    id,
    text: note.text,
    writer: from.writer,
    true_from: note.from ?? null,
    true_until: note.until ?? null,
    created_at: now,
  })}`;
  yield* sql`insert into note_words ${sql.insert({
    note_id: id,
    text: `${note.text}${beforeMattersWhen}${note.mattersWhen}`,
  })}`;
  yield* Effect.forEach(
    from.events,
    (event) => sql`insert into note_messages ${sql.insert({ note_id: id, event_id: event })}`,
    { discard: true },
  );

  if (from.group !== null) {
    yield* sql`insert into note_access ${sql.insert({
      note_id: id,
      group_id: from.group,
      created_at: now,
    })}`;
  }
  yield* sql`
    insert into note_access (note_id, group_id, created_at, with_changes)
    select ${id}, group_id, ${now}, 1 from note_access
    where with_changes = 1 and ${sql.in(
      "note_id",
      from.replaces.map((old) => old.id),
    )}
    group by group_id having count(*) = ${from.replaces.length}
    on conflict (note_id, group_id) do update set with_changes = 1
  `;
  yield* Effect.forEach(
    from.replaces,
    (old) =>
      Effect.andThen(
        sql`delete from note_replacements where note_id = ${old.id}
          and by_note_id not in (select value from json_each(${JSON.stringify(from.alongside ?? [])}))`,
        sql`insert into note_replacements ${sql.insert({
          note_id: old.id,
          by_note_id: id,
          why: old.why,
        })}`,
      ),
    { discard: true },
  );
  const [replacesPinned] = yield* sql`
    select 1 from pinned_notes where ${sql.in(
      "note_id",
      from.replaces.map((old) => old.id),
    )}
  `;

  if (note.pinned ?? replacesPinned !== undefined) {
    yield* pin(id, now);
  }

  return id;
});

export const insertNote = Effect.fn("notes.insert")(function* (
  threadId: string,
  note: NewNote,
  writer: "reply" | "background",
  onlyForOwner = false,
) {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const owner = yield* ownerId();
      const sources = yield* sourcesIn(threadId, note.messages);
      const group = onlyForOwner ? null : Option.getOrNull(yield* groupWorkspaceOf(threadId));
      const replaces = note.replaces ?? { notes: [], why: "changed" };

      const replaced = yield* checkReplaced(
        group,
        replaces,
        sources.some(({ authorId }) => authorId === owner),
        owner,
      );

      return yield* storeNote(note, {
        events: sources.map(({ id }) => id),
        group,
        replaces: replaced.map((id) => ({ id, why: replaces.why })),
        writer,
      });
    }),
  );
});

export const saveNote = Effect.fn("notes.save")(function* (threadId: string, note: NewNote) {
  const id = yield* insertNote(threadId, note, "reply");

  yield* embedNotes().pipe(Effect.timeout("2 seconds"), Effect.ignore);

  return id;
});
