import { Clock, Duration, Effect, Layer, Option, Schedule, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { ownerId } from "#people.ts";
import { threadChanged } from "#thread/events.ts";
import { addInput } from "#thread/queue.ts";
import { startThread } from "#thread/threads.ts";
import { Wakeup } from "#thread/wakeup.ts";

export const Trigger = Schema.Struct({ kind: Schema.Literal("time"), start: Schema.Int });

const Enabled = Schema.Struct({
  id: Schema.Int,
  instructions: Schema.String,
  trigger: Schema.fromJsonString(Trigger),
  lastDue: Schema.NullOr(Schema.Int),
});

const nextDue = ({ trigger, lastDue }: typeof Enabled.Type) =>
  lastDue === null ? Option.some(trigger.start) : Option.none();

const enabledAutomations = Effect.fnUntraced(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Enabled,
    execute: () => sql`
      select automations.id, automations.instructions, automations.trigger,
        max(automation_runs.due_at) as lastDue
      from automations
      left join automation_runs on automation_runs.automation_id = automations.id
      where automations.enabled_at is not null and automations.deleted_at is null
      group by automations.id
      order by automations.id
    `,
  });

  return yield* find(undefined);
});

const startRun = Effect.fnUntraced(function* (
  { id, instructions }: typeof Enabled.Type,
  dueAt: number,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const threadId = yield* startThread();

  yield* sql`insert into automation_runs ${sql.insert({
    automation_id: id,
    thread_id: threadId,
    due_at: dueAt,
    created_at: now,
  })}`;
  yield* addInput({
    threadId,
    data: {
      authorId: yield* ownerId(),
      automationId: id,
      content: [
        {
          type: "text",
          text: `It's time for automation ${id}. Its instructions:\n\n${instructions}`,
        },
      ],
    },
  });

  return threadId;
});

export const runDue = Effect.fn("automations.runDue")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const now = yield* Clock.currentTimeMillis;

  const { started, upcoming } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const scheduled = (yield* enabledAutomations()).flatMap((automation) =>
        Option.match(nextDue(automation), {
          onNone: () => [],
          onSome: (dueAt) => [{ automation, dueAt }],
        }),
      );
      const started = yield* Effect.forEach(
        scheduled.filter(({ dueAt }) => dueAt <= now),
        ({ automation, dueAt }) => startRun(automation, dueAt, now),
      );
      const later = scheduled.flatMap(({ dueAt }) => (dueAt > now ? [dueAt] : []));

      return {
        started,
        upcoming: later.length === 0 ? Option.none<number>() : Option.some(Math.min(...later)),
      };
    }),
  );

  if (started.length > 0) {
    yield* wake;
    yield* Effect.forEach(started, threadChanged, { discard: true });
  }

  return upcoming;
});

const timer = Effect.gen(function* () {
  const upcoming = yield* runDue();
  const now = yield* Clock.currentTimeMillis;

  yield* Option.match(upcoming, {
    onNone: () => Effect.never,
    onSome: (dueAt) => Effect.sleep(Duration.millis(dueAt - now)),
  });
}).pipe(Effect.forever);

export const RunAutomations = Layer.effectDiscard(
  timer.pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not run automations", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(30))),
    Effect.forkScoped,
  ),
);
