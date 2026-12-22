import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { UpcomingEvent } from "@lumkin/api/events.ts";
import { Wakeup } from "#thread/wakeup.ts";

export class CantSend extends Data.TaggedError("CantSend")<{ readonly why: string }> {}

export const sendFromRun = Effect.fn("automations.send")(function* (
  runThreadId: number,
  toolCallId: string,
  text: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const createdAt = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Schema.Int,
    Result: Schema.Struct({
      id: Schema.Int,
      deleted: Schema.BooleanFromBit,
      blocked: Schema.BooleanFromBit,
    }),
    execute: (id) => sql`
      select automation_runs.id, automations.deleted_at is not null as deleted,
        external_threads.blocked_at is not null as blocked
      from automation_runs
      join automations on automations.id = automation_runs.automation_id
      left join external_threads on external_threads.thread_id = automations.thread_id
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
        return yield* new CantSend({ why: "send_message works only in an automation's run." });
      }
      if (run.value.deleted) {
        return yield* new CantSend({ why: "This automation was deleted, so nothing was sent." });
      }
      if (run.value.blocked) {
        return yield* new CantSend({
          why: "You can't message that chat anymore: you were removed or blocked there.",
        });
      }

      yield* sql`insert into automation_messages ${sql.insert({
        run_id: run.value.id,
        tool_call_id: toolCallId,
        text,
        created_at: createdAt,
      })} on conflict (run_id, tool_call_id) do nothing`;
    }),
  );
  yield* wake;
});

export const waitingMessages = Effect.fn("automations.waitingMessages")(function* (
  threadId: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Int,
    Result: Schema.Struct({
      id: Schema.Int,
      automationId: Schema.Int,
      name: Schema.NullOr(Schema.String),
      runThreadId: Schema.NullOr(Schema.Int),
      text: Schema.String,
      about: Schema.NullOr(Schema.fromJsonString(UpcomingEvent)),
    }),
    execute: (id) => sql`
      select automation_messages.id, automations.id as automationId, automations.name,
        automation_runs.thread_id as runThreadId, automation_messages.text,
        automation_messages.about
      from automation_messages
      join automation_runs on automation_runs.id = automation_messages.run_id
      join automations on automations.id = automation_runs.automation_id
      where automations.thread_id = ${id} and automation_messages.event_id is null
      order by automation_messages.id
    `,
  });

  return yield* find(threadId);
});

export const messageSent = Effect.fn("automations.messageSent")(function* (
  id: number,
  eventId: number,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update automation_messages set event_id = ${eventId} where id = ${id}`;
});
