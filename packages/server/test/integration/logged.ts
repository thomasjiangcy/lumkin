import { randomUUID } from "node:crypto";

import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const logged = Effect.fnUntraced(function* (
  threadId: string,
  type: string,
  data: object,
  createdAt = 0,
) {
  const sql = yield* SqlClient.SqlClient;
  const [event] = yield* sql<{ readonly seq: number }>`
    insert into events ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      type,
      data: JSON.stringify(data),
      created_at: createdAt,
    })} returning seq
  `;

  return event?.seq ?? 0;
});
