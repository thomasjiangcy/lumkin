import { Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import type { CardToShare } from "@lumkin/api/events.ts";
import { placeFor } from "#notifications/place.ts";
import { addToQueueOnce } from "#thread/queue.ts";
import { Wakeup } from "#thread/wakeup.ts";

export class CantSend extends Data.TaggedError("CantSend")<{ readonly why: string }> {}

const send = Effect.fnUntraced(function* (
  runThreadId: string,
  toolCallId: string,
  text: string,
  card?: typeof CardToShare.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({
      automationId: Id,
      name: Schema.NullOr(Schema.String),
      home: Id,
      deleted: Schema.BooleanFromBit,
    }),
    execute: (id) => sql`
      select automations.id as automationId, automations.name, automations.thread_id as home,
        automations.deleted_at is not null as deleted
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      where automation_runs.thread_id = ${id}
    `,
  });

  if (text.trim() === "") {
    return yield* new CantSend({ why: "There's no text to send." });
  }

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const run = yield* find(runThreadId);

      if (Option.isNone(run)) {
        return yield* new CantSend({
          why: "thread__send_message works only in an automation's run.",
        });
      }
      if (run.value.deleted) {
        return yield* new CantSend({ why: "This automation was deleted, so nothing was sent." });
      }
      const place = yield* placeFor(run.value.home);
      const blocked = yield* sql`
        select 1 from external_threads where thread_id = ${place} and blocked_at is not null
      `;

      if (blocked.length > 0) {
        return yield* new CantSend({
          why: "You can't message that chat anymore: you were removed or blocked there.",
        });
      }

      const { automationId, name } = run.value;

      yield* addToQueueOnce(`sent:${runThreadId}:${toolCallId}`, place, {
        kind: "notice",
        data: {
          automationId,
          ...(name === null ? {} : { name }),
          runThreadId,
          ...(card === undefined ? {} : { card }),
          content: [{ type: "text", text }],
        },
      });
    }),
  );
  yield* wake;
});

export const sendFromRun = Effect.fn("automations.send")(
  (runThreadId: string, toolCallId: string, text: string) => send(runThreadId, toolCallId, text),
);

export const cardFromRun = Effect.fn("automations.showCard")(send);
