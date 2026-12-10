import { Cause, Clock, Duration, Effect, Exit, Metric, Option, Predicate } from "effect";
import { SqlClient } from "effect/sql";

import { connectedResult, declinedResult, notSwitchedResult, switchedResult } from "@lumkin/api";
import { stoppedResult, turnFinished } from "@lumkin/api/events.ts";
import { text } from "#tools/tool.ts";
import {
  type Claim,
  claimThread,
  claimLasts,
  nextExpiry,
  releaseClaim,
  renewClaim,
} from "./claims.ts";
import { askedChange, takeAnswered } from "./asks.ts";
import { unfinishedCalls } from "./calls.ts";
import { appendInTransaction, readEvents, threadChanged } from "./events.ts";
import { copyAttachments } from "./attachments.ts";
import { takeInputs, waitingInputs } from "./queue.ts";
import { Stops } from "./stops.ts";
import { Wakeup } from "./wakeup.ts";

/**
 * "done" or "failed" ends the turn, unless more input is waiting. "waiting" leaves it waiting for
 * the owner to answer an ask.
 */
export type Step<E, R> = (
  claim: Claim,
) => Effect.Effect<"continue" | "waiting" | "done" | "failed", E, R>;

// One transaction, so that an input cannot arrive between checking and finishing.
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

      return true;
    }),
  );

  if (finished) {
    yield* threadChanged(claim.threadId);
  }
});

/**
 * Ends the turn at once, even if more input is waiting, which starts the next turn. Each tool that
 * started and didn't finish is given a result, so the model knows it may have done part of its work.
 */
const endStopped = Effect.fn("worker.endStopped")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const ended = yield* sql.withTransaction(
    Effect.gen(function* () {
      const events = yield* readEvents(claim.threadId);

      // It had just finished.
      if (events.at(-1)?.type === turnFinished) {
        return false;
      }

      for (const toolCallId of unfinishedCalls(events)) {
        yield* appendInTransaction(claim, {
          type: "tool-finished",
          data: { toolCallId, content: text(stoppedResult), isError: true },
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

/**
 * Finishes the calls whose asks the owner answered: going on without what was asked for, or
 * stopping the turn. Returns whether the turn was stopped.
 */
const finishAnswered = Effect.fn("worker.finishAnswered")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const answered = yield* sql.withTransaction(
    Effect.gen(function* () {
      const answered = yield* takeAnswered(claim.threadId);

      for (const { toolCallId, capability, answer, account } of answered) {
        const change = yield* askedChange(claim.threadId, toolCallId);

        if (answer === "declined") {
          yield* appendInTransaction(claim, {
            type: "tool-finished",
            data: {
              toolCallId,
              content: text(Option.isNone(change) ? declinedResult(capability) : notSwitchedResult),
              isError: true,
            },
          });
        }
        if (answer === "connected") {
          yield* appendInTransaction(claim, {
            type: "tool-finished",
            data: {
              toolCallId,
              content: text(
                Option.isNone(change) || account !== null
                  ? connectedResult(capability, account)
                  : switchedResult(change.value.key, change.value.value),
              ),
              isError: false,
            },
          });
        }
      }

      return answered;
    }),
  );

  if (answered.length > 0) {
    yield* threadChanged(claim.threadId);
  }
  if (answered.some(({ answer }) => answer === "stopped")) {
    yield* endStopped(claim);
    return true;
  }

  return false;
});

export const runIteration = Effect.fn("worker.iteration")(function* <E, R>(
  claim: Claim,
  step: Step<E, R>,
) {
  if (yield* finishAnswered(claim)) {
    return;
  }

  yield* copyAttachments(claim.threadId, yield* takeInputs(claim));

  const outcome = yield* step(claim);

  if (outcome === "done" || outcome === "failed") {
    yield* finishTurn(claim, outcome);
  }
});

/**
 * How long to wait before trying a failed iteration again, each time it fails. One that fails once
 * more ends the turn. The worker keeps the claim while it waits, so no other worker starts it.
 */
const retryWaits = [Duration.seconds(2), Duration.seconds(4), Duration.seconds(8)];

// Another worker has the thread now, so trying again here would get in its way.
const lostClaim = (cause: Cause.Cause<unknown>) =>
  Option.exists(Cause.findErrorOption(cause), Predicate.isTagged("ClaimLost"));

/**
 * Runs an iteration, trying it again if it fails, whether from an error or a bug, so that a turn
 * always ends. Being stopped, or losing the claim, isn't a failure, and isn't tried again.
 */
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

/** What made a worker look at the queue: a message, its timer, or having just worked. */
type Trigger = "wake" | "timer" | "again";

/**
 * Every look at the queue, by `trigger` and whether it `found` work. Looks after a wake-up that
 * find nothing are expected, one fewer than the idle workers. Looks by the timer that find work
 * mean a wake-up was missed, or a claim expired.
 */
export const looks = Metric.counter("lumkin.worker.looks", { incremental: true });

// Idle workers look after each wake and each expired claim, so most looks would be empty traces.

/** The longest an idle worker waits before looking again, even if nothing has woken it. */
const longestIdle = Duration.minutes(1);
const untraced = Effect.withTracerEnabled(false);

/** Returns whether there was anything to do. Nothing is, until `ready`. */
const workOnce = <E, R>(step: Step<E, R>, ready: Effect.Effect<boolean>, trigger: Trigger) =>
  Effect.acquireUseRelease(
    untraced(Effect.flatMap(ready, (yes) => (yes ? claimThread() : Effect.succeedNone))),
    Option.match({
      onNone: () => Effect.succeed(false),
      onSome: (claim) =>
        Effect.gen(function* () {
          const { whenStopped } = yield* Stops;
          const stopped = yield* whenStopped(claim.threadId);
          // A lost claim stops the step, because another worker may have started it again.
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
      // After a failure retries couldn't handle, such as the database refusing to record that the
      // turn failed, the claim is left to expire, so that it is not tried again at once.
      Option.isSome(claim) && (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))
        ? untraced(releaseClaim(claim.value))
        : Effect.void,
  );

/** Returns what should start the next look. */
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

  // Until a message arrives, or a claim runs out, since its thread may then need a worker. A claim
  // that ran out during the look counts. In case a wake-up was missed, a minute at most.
  const runsOut = yield* untraced(nextExpiry(lookedAt)).pipe(
    Effect.map(Option.match({ onNone: () => longestIdle, onSome: Duration.min(longestIdle) })),
    // Unsure when, so it looks again soon.
    Effect.orElseSucceed(() => Duration.seconds(1)),
  );

  return yield* Effect.raceFirst(
    Effect.as(woken, "wake" as const),
    Effect.as(Effect.sleep(runsOut), "timer" as const),
  );
});

/** Never ends. Run it more than once to work on several threads at a time. */
export const work = Effect.fnUntraced(function* <E, R>(
  step: Step<E, R>,
  /** Whether there's a model to work with. Until then, messages wait. Wake the workers after. */
  ready: Effect.Effect<boolean> = Effect.succeed(true),
) {
  let trigger: Trigger = "again";

  while (true) {
    trigger = yield* workOrWait(step, ready, trigger);
  }
});
