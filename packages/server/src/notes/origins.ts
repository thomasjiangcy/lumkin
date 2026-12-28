import { Effect, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ownerId } from "#people.ts";
import type { Note } from "./found.ts";
import { beforeMattersWhen } from "./notes.ts";
import { withSources } from "./sources.ts";

const Origin = Schema.Struct({
  noteId: Id,
  group: Schema.NullOr(Id),
  events: Schema.fromJsonString(Schema.Array(Id)),
  byOwner: Schema.BooleanFromBit,
  mattersWhen: Schema.String,
});

export const withOrigins = Effect.fnUntraced(function* (
  threadId: string,
  notes: ReadonlyArray<Note>,
) {
  const sql = yield* SqlClient.SqlClient;
  const owner = yield* ownerId();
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
      where note_messages.note_id in (select value from json_each(${JSON.stringify(notes.map(({ id }) => id))}))
      group by note_messages.note_id
    `,
  });
  const origins = new Map((yield* find(undefined)).map(({ noteId, ...from }) => [noteId, from]));

  return (yield* withSources(threadId, notes)).flatMap((note) => {
    const origin = origins.get(note.id);

    return origin === undefined ? [] : [{ ...note, ...origin }];
  });
});
