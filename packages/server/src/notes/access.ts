import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";

import { groupWorkspaceOf } from "#thread/kind.ts";
import { visibleTo } from "./notes.ts";

const groupOf = (threadId: string) =>
  Effect.flatMap(groupWorkspaceOf(threadId), Effect.fromOption).pipe(Effect.orDie);

export const noteWithId = Effect.fnUntraced(function* (id: string) {
  const [found, another] = (yield* visibleTo(null, "all")).filter(
    ({ note, replaced }) => !replaced && !note.ended && note.id.startsWith(id),
  );

  return another === undefined ? Option.fromUndefinedOr(found?.note) : Option.none();
});

export const seesNote = Effect.fn("notes.seesNote")(function* (groupThreadId: string, id: string) {
  const visible = yield* visibleTo(yield* groupOf(groupThreadId), "all");

  return visible.some(({ note, replaced }) => note.id === id && !replaced);
});

export const showNote = Effect.fn("notes.show")(function* (id: string, groupThreadId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into note_access ${sql.insert({
      note_id: id,
      group_id: yield* groupOf(groupThreadId),
      created_at: yield* Clock.currentTimeMillis,
      with_changes: 1,
    })} on conflict (note_id, group_id) do update set with_changes = 1
  `;
});

export const stopShowingNote = Effect.fn("notes.stopShowing")(function* (
  id: string,
  groupThreadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const stopped = yield* sql<{ readonly id: string }>`
    with recursive earlier (id) as (
      select ${id}
      union
      select note_id from note_replacements join earlier on by_note_id = earlier.id
    )
    delete from note_access where with_changes = 1 and note_id in (select id from earlier)
      and group_id = ${yield* groupOf(groupThreadId)}
    returning note_id as id
  `;

  return stopped.some((row) => row.id === id);
});
