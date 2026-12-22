import { Clock, Duration, Effect, Layer, Option, Queue, Schedule, Schema, Stream } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { ownerId } from "#people.ts";
import { threadChanged } from "#thread/events.ts";
import { addInput } from "#thread/queue.ts";
import { startThread } from "#thread/threads.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { type Automation, dueIn, keptAutomations, ownersZone } from "./automations.ts";

const startRun = Effect.fnUntraced(function* (
  { id, instructions }: Pick<Automation, "id" | "instructions">,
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
          text: `It's time for automation ${id}. Its instructions:\n\n${instructions ?? ""}`,
        },
      ],
    },
  });

  return threadId;
});

const sendReminder = Effect.fnUntraced(function* (
  id: number,
  message: string,
  dueAt: number,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const insert = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.Int }),
    execute: () =>
      sql`insert into automation_runs ${sql.insert({
        automation_id: id,
        due_at: dueAt,
        created_at: now,
      })} returning id`,
  });
  const run = yield* insert(undefined);

  yield* sql`insert into automation_messages ${sql.insert({
    run_id: run.id,
    tool_call_id: "",
    text: message,
    created_at: now,
  })}`;
});

export const runDue = Effect.fn("automations.runDue")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { wake } = yield* Wakeup;
  const now = yield* Clock.currentTimeMillis;

  const { started, upcoming } = yield* sql.withTransaction(
    Effect.gen(function* () {
      const zone = yield* ownersZone;
      const scheduled = (yield* keptAutomations()).map((automation) => ({
        automation,
        ...dueIn(automation, zone, now),
      }));
      const started = yield* Effect.forEach(
        scheduled.flatMap(({ automation, due }) =>
          due === undefined || automation.running ? [] : [{ automation, due }],
        ),
        ({ automation, due }) =>
          automation.message === null
            ? Effect.map(startRun(automation, due, now), Option.some)
            : Effect.as(
                sendReminder(automation.id, automation.message, due, now),
                Option.none<number>(),
              ),
      );
      const later = scheduled.flatMap(({ next }) => (next === undefined ? [] : [next]));

      return {
        started,
        upcoming: later.length === 0 ? Option.none<number>() : Option.some(Math.min(...later)),
      };
    }),
  );

  if (started.length > 0) {
    yield* wake;
    yield* Effect.forEach(started.flatMap(Option.toArray), threadChanged, { discard: true });
  }

  return upcoming;
});

const longestSleep = Duration.days(1);

const timer = Effect.gen(function* () {
  const updates = yield* (yield* Updates).listen("automations");
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => type === "automations-changed" || type === "settings-changed"),
    Stream.runForEach(() => Queue.offer(changes, undefined)),
    Effect.forkScoped,
  );

  while (true) {
    const upcoming = yield* runDue();
    const now = yield* Clock.currentTimeMillis;
    const due = Option.match(upcoming, {
      onNone: () => Effect.never,
      onSome: (dueAt) => Effect.sleep(Duration.min(Duration.millis(dueAt - now), longestSleep)),
    });

    yield* Effect.raceFirst(due, Queue.take(changes));
  }
}).pipe(Effect.scoped);

export const RunAutomations = Layer.effectDiscard(
  timer.pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not run automations", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(30))),
    Effect.forkScoped,
  ),
);
