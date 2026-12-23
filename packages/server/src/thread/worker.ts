import { Cause, Clock, Duration, Effect, Exit, Metric, Option, Predicate } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { failureTold, recordFailure, waitingFailures } from "#automations/failures.ts";
import { messageSent, waitingMessages } from "#automations/messages.ts";
import { text } from "#tools/tool.ts";
import {
  type Claim,
  claimThread,
  claimLasts,
  nextExpiry,
  releaseClaim,
  renewClaim,
} from "./claims.ts";
import { takeAnswered } from "./asks.ts";
import { unfinishedCalls } from "./calls.ts";
import { appendInTransaction, type Event, lastEvent, readEvents, threadChanged } from "./events.ts";
import { copyAttachments } from "./attachments.ts";
import { takeInputs, waitingInputs } from "./queue.ts";
import { transcribeWaiting } from "./recordings.ts";
import { Stops } from "./stops.ts";
import { Wakeup } from "./wakeup.ts";

export const stoppedResult = "Stopped before it finished.";

export type Step<E, R> = (claim: Claim) => Effect.Effect<"continue" | "done" | "failed", E, R>;

const finishTurn = Effect.fn("worker.finishTurn")(function* (
  claim: Claim,
  reason: "done" | "failed",
) {
  const sql = yield* SqlClient.SqlClient;

  const finished = yield* sql.withTransaction(
    Effect.gen(function* () {
      const waiting = yield* waitingInputs(claim.threadId);

      if (waiting.length > 0) {
        return false;
      }

      yield* appendInTransaction(claim, { type: turnFinished, data: { reason } });

      if (reason === "failed") {
        yield* recordFailure(claim.threadId);
      }

      return true;
    }),
  );

  if (finished) {
    yield* threadChanged(claim.threadId);
  }
});

const endStopped = Effect.fn("worker.endStopped")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const ended = yield* sql.withTransaction(
    Effect.gen(function* () {
      const events = yield* readEvents(claim.threadId);

      if (events.at(-1)?.type === turnFinished) {
        return false;
      }

      for (const toolCallId of unfinishedCalls(events)) {
        yield* appendInTransaction(claim, {
          type: "tool-finished",
          data: { toolCallId, content: text(stoppedResult), isError: true, stopped: true },
        });
      }

      yield* appendInTransaction(claim, { type: turnFinished, data: { reason: "stopped" } });

      return true;
    }),
  );

  if (ended) {
    yield* threadChanged(claim.threadId);
  }
});

const callsPending = (event: Event | undefined) =>
  event?.type === "model-responded" && event.data.content.some(({ type }) => type === "toolCall");

const deliverAnswers = Effect.fn("worker.deliverAnswers")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const delivered = yield* sql.withTransaction(
    Effect.gen(function* () {
      const last = yield* lastEvent(claim.threadId);

      if (callsPending(last)) {
        return { answered: 0, quiet: false };
      }
      const answered = yield* takeAnswered(claim.threadId);

      for (const ask of answered) {
        yield* appendInTransaction(claim, {
          type: "answered",
          data:
            ask.answer === "declined"
              ? { toolCallId: ask.toolCallId, answer: ask.answer }
              : {
                  toolCallId: ask.toolCallId,
                  answer: ask.answer,
                  result: ask.result,
                  ...(ask.connected === null ? {} : { connected: ask.connected }),
                },
        });
      }

      const betweenTurns = last === undefined || last.type === turnFinished;
      const quiet =
        answered.length > 0 &&
        betweenTurns &&
        answered.every(({ answer }) => answer === "declined") &&
        (yield* waitingInputs(claim.threadId)).length === 0;

      if (quiet) {
        yield* appendInTransaction(claim, { type: turnFinished, data: { reason: "done" } });
      }

      return { answered: answered.length, quiet };
    }),
  );

  if (delivered.answered > 0) {
    yield* threadChanged(claim.threadId);
  }

  return delivered.quiet;
});

const deliverFromRuns = Effect.fn("worker.deliverFromRuns")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const delivered = yield* sql.withTransaction(
    Effect.gen(function* () {
      const last = yield* lastEvent(claim.threadId);

      if (last !== undefined && last.type !== turnFinished) {
        return { count: 0, quiet: false };
      }
      const messages = yield* waitingMessages(claim.threadId);
      const failures = yield* waitingFailures(claim.threadId);

      for (const { toolCallId, runId, automationId, name, runThreadId, text, about } of messages) {
        const sent = yield* appendInTransaction(claim, {
          type: "sent",
          data: {
            automationId,
            ...(name === null ? {} : { name }),
            ...(runThreadId === null ? {} : { runThreadId }),
            ...(about === null ? {} : { event: about }),
            content: text === "" ? [] : [{ type: "text", text }],
          },
        });
        yield* messageSent(runId, toolCallId, sent.id);
      }
      for (const { runId, error, ...run } of failures) {
        const told = yield* appendInTransaction(claim, {
          type: "run-failed",
          data: { ...run, ...(error === null ? {} : { error }) },
        });
        yield* failureTold(runId, told.id);
      }

      const count = messages.length + failures.length;
      const quiet = count > 0 && (yield* waitingInputs(claim.threadId)).length === 0;

      if (quiet) {
        yield* appendInTransaction(claim, { type: turnFinished, data: { reason: "done" } });
      }

      return { count, quiet };
    }),
  );

  if (delivered.count > 0) {
    yield* threadChanged(claim.threadId);
  }

  return delivered.quiet;
});

export const runIteration = Effect.fn("worker.iteration")(function* <E, R>(
  claim: Claim,
  step: Step<E, R>,
) {
  if ((yield* deliverAnswers(claim)) || (yield* deliverFromRuns(claim))) {
    return;
  }

  yield* transcribeWaiting(claim.threadId);
  yield* copyAttachments(claim.threadId, yield* takeInputs(claim));

  const outcome = yield* step(claim);

  if (outcome === "done" || outcome === "failed") {
    yield* finishTurn(claim, outcome);
  }
});

const retryWaits = [Duration.seconds(2), Duration.seconds(4), Duration.seconds(8)];

const lostClaim = (cause: Cause.Cause<unknown>) =>
  Option.exists(Cause.findErrorOption(cause), Predicate.isTagged("ClaimLost"));

const runWithRetries = Effect.fnUntraced(function* <E, R>(claim: Claim, step: Step<E, R>) {
  for (const wait of [...retryWaits, undefined]) {
    const exit = yield* Effect.exit(runIteration(claim, step));

    if (Exit.isSuccess(exit)) {
      return;
    }
    if (Cause.hasInterruptsOnly(exit.cause) || lostClaim(exit.cause)) {
      return yield* Effect.failCause(exit.cause);
    }
    if (wait === undefined) {
      yield* Effect.logError("Step failed, so the turn has failed", exit.cause);

      return yield* finishTurn(claim, "failed");
    }

    yield* Effect.logWarning(`Step failed, trying again in ${Duration.format(wait)}`, exit.cause);
    yield* Effect.sleep(wait);
  }
});

const keepRenewing = (claim: Claim) =>
  Effect.forever(Effect.delay(renewClaim(claim), Duration.divideUnsafe(claimLasts, 3)));

type Trigger = "wake" | "timer" | "again";

export const looks = Metric.counter("lumkin.worker.looks", { incremental: true });

const longestIdle = Duration.minutes(1);
const untraced = Effect.withTracerEnabled(false);

const workOnce = <E, R>(step: Step<E, R>, ready: Effect.Effect<boolean>, trigger: Trigger) =>
  Effect.acquireUseRelease(
    untraced(Effect.flatMap(ready, (yes) => (yes ? claimThread() : Effect.succeedNone))),
    Option.match({
      onNone: () => Effect.succeed(false),
      onSome: (claim) =>
        Effect.gen(function* () {
          const { whenStopped } = yield* Stops;
          const stopped = yield* whenStopped(claim.threadId);
          const run = Effect.raceFirst(runWithRetries(claim, step), keepRenewing(claim));
          const wasStopped = yield* Effect.raceFirst(
            Effect.as(run, false),
            Effect.as(stopped, true),
          );

          if (wasStopped) {
            yield* endStopped(claim);
          }

          return true;
        }).pipe(
          Effect.scoped,
          Effect.withSpan("worker.work", {
            attributes: { "thread.id": claim.threadId, "worker.trigger": trigger },
          }),
        ),
    }),
    (claim, exit) =>
      Option.isSome(claim) && (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))
        ? untraced(releaseClaim(claim.value))
        : Effect.void,
  );

const workOrWait = Effect.fnUntraced(function* <E, R>(
  step: Step<E, R>,
  ready: Effect.Effect<boolean>,
  trigger: Trigger,
) {
  const { nextWake } = yield* Wakeup;
  const woken = yield* nextWake;
  const lookedAt = yield* Clock.currentTimeMillis;
  const worked = yield* workOnce(step, ready, trigger).pipe(
    Effect.catchCause((cause) => Effect.as(Effect.logError("Work failed", cause), false)),
  );

  yield* Metric.update(Metric.withAttributes(looks, { trigger, found: String(worked) }), 1);

  if (worked) {
    return "again" as const;
  }

  const runsOut = yield* untraced(nextExpiry(lookedAt)).pipe(
    Effect.map(Option.match({ onNone: () => longestIdle, onSome: Duration.min(longestIdle) })),
    Effect.orElseSucceed(() => Duration.seconds(1)),
  );

  return yield* Effect.raceFirst(
    Effect.as(woken, "wake" as const),
    Effect.as(Effect.sleep(runsOut), "timer" as const),
  );
});

export const work = Effect.fnUntraced(function* <E, R>(
  step: Step<E, R>,
  ready: Effect.Effect<boolean> = Effect.succeed(true),
) {
  let trigger: Trigger = "again";

  while (true) {
    trigger = yield* workOrWait(step, ready, trigger);
  }
});
