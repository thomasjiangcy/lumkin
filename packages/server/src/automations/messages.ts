import { Clock, Data, Effect, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { Id } from "@lumkin/api/ids.ts";
import { UpcomingEvent } from "@lumkin/api/events.ts";
import { placeFor } from "#notifications/place.ts";
import { Wakeup } from "#thread/wakeup.ts";

export class CantSend extends Data.TaggedError("CantSend")<{ readonly why: string }> {}

export const sendFromRun = Effect.fn("automations.send")(function* (
  runThreadId: string,
  toolCallId: string,
  text: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const createdAt = yield* Clock.currentTimeMillis;
  const find = SqlSchema.findOneOption({
    Request: Id,
    Result: Schema.Struct({ id: Id, home: Id, deleted: Schema.BooleanFromBit }),
    execute: (id) => sql`
      select automation_runs.id, automations.thread_id as home,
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

      yield* sql`insert into automation_messages ${sql.insert({
        run_id: run.value.id,
        tool_call_id: toolCallId,
        text,
        thread_id: place,
        created_at: createdAt,
      })} on conflict (run_id, tool_call_id) do nothing`;
    }),
  );
  yield* wake;
});

export const waitingMessages = Effect.fn("automations.waitingMessages")(function* (
  threadId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Id,
    Result: Schema.Struct({
      runId: Id,
      toolCallId: Schema.String,
      automationId: Id,
      name: Schema.NullOr(Schema.String),
      runThreadId: Schema.NullOr(Id),
      text: Schema.String,
      about: Schema.NullOr(Schema.fromJsonString(UpcomingEvent)),
    }),
    execute: (id) => sql`
      select automation_messages.run_id as runId,
        automation_messages.tool_call_id as toolCallId, automations.id as automationId, automations.name,
        automation_runs.thread_id as runThreadId, automation_messages.text,
        automation_messages.about
      from automation_messages
      join automation_runs on automation_runs.id = automation_messages.run_id
      join automations on automations.id = automation_runs.automation_id
      where automation_messages.thread_id = ${id} and automation_messages.event_id is null
      order by automation_messages.seq
    `,
  });

  return yield* find(threadId);
});

export const messageSent = Effect.fn("automations.messageSent")(function* (
  runId: string,
  toolCallId: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`update automation_messages set event_id = ${eventId}
    where run_id = ${runId} and tool_call_id = ${toolCallId}`;
});
