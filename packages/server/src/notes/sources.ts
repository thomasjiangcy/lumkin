import { Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { ownersZone } from "#automations/automations.ts";
import { groupNames } from "#external/threads.ts";
import { groupWorkspaceOf } from "#thread/kind.ts";
import { dayOf } from "./day.ts";
import type { Note, Sourced } from "./found.ts";

const Row = Schema.Struct({
  id: Id,
  by: Schema.fromJsonString(Schema.Array(Schema.NullOr(Schema.String))),
  at: Schema.Int,
  groups: Schema.fromJsonString(Schema.Array(Id)),
});

export const withSources = Effect.fn("notes.withSources")(function* <const One extends Note>(
  threadId: string,
  notes: ReadonlyArray<One>,
) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownersZone;
  const inPrivate = Option.isNone(yield* groupWorkspaceOf(threadId));
  const find = SqlSchema.findAll({
    Request: Schema.Array(Id),
    Result: Row,
    execute: (ids) => sql`
      select note_id as id, json_group_array(distinct events.data ->> 'authorName' order by events.seq) as by,
        max(events.data ->> 'receivedAt') as at,
        (select json_group_array(group_id) from note_access
          where note_access.note_id = note_messages.note_id) as groups
      from note_messages join events on events.id = event_id
      where note_id in (select value from json_each(${JSON.stringify(ids)}))
      group by note_id
    `,
  });
  const rows = new Map((yield* find(notes.map(({ id }) => id))).map((row) => [row.id, row]));
  const names = yield* groupNames([...rows.values()].flatMap(({ groups }) => groups));

  return notes.flatMap((note): ReadonlyArray<One & Sourced> => {
    const row = rows.get(note.id);

    return row === undefined
      ? []
      : [
          {
            ...note,
            saidBy: row.by,
            saidOn: dayOf(row.at, zone),
            ...(inPrivate ? { groups: row.groups.map((id) => names.get(id) ?? null) } : {}),
          },
        ];
  });
});
