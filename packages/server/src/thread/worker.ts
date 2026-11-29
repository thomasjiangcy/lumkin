import { Cause, Duration, Effect, Exit, Metric, Option } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { type Claim, claimThread, claimLasts, releaseClaim, renewClaim } from "./claims.ts";
import { appendInTransaction } from "./events.ts";
import { takeInputs, waitingInputs } from "./queue.ts";
import { Updates } from "./updates.ts";
import { Wakeup } from "./wakeup.ts";

/** "done" or "failed" ends the turn, unless more input is waiting. */
export type Step<E, R> = (claim: Claim) => Effect.Effect<"continue" | "done" | "failed", E, R>;

// One transaction, so that an input cannot arrive between checking and finishing.
const finishTurn = Effect.fn("worker.finishTurn")(function* (
  claim: Claim,
  reason: "done" | "failed",
) {
  const sql = yield* SqlClient.SqlClient;
  const { changed } = yield* Updates;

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
    yield* changed(claim.threadId);
  }
});

export const runIteration = Effect.fn("worker.iteration")(function* <E, R>(
  claim: Claim,
  step: Step<E, R>,
) {
  yield* takeInputs(claim);

  const outcome = yield* step(claim);

  if (outcome !== "continue") {
    yield* finishTurn(claim, outcome);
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

// Each worker looks every second, so a trace for each look would be mostly empty ones.
const untraced = Effect.withTracerEnabled(false);

/** Returns whether there was anything to do. */
const workOnce = <E, R>(step: Step<E, R>, trigger: Trigger) =>
  Effect.acquireUseRelease(
    untraced(claimThread()),
    Option.match({
      onNone: () => Effect.succeed(false),
      onSome: (claim) =>
        // A lost claim stops the step, because another worker may have started it again.
        Effect.raceFirst(runIteration(claim, step), keepRenewing(claim)).pipe(
          Effect.as(true),
          Effect.withSpan("worker.work", {
            attributes: { "thread.id": claim.threadId, "worker.trigger": trigger },
          }),
        ),
    }),
    (claim, exit) =>
      // After a failure the claim is left to expire, so that the step is not retried at once.
      Option.isSome(claim) && (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))
        ? untraced(releaseClaim(claim.value))
        : Effect.void,
  );

/** Returns what should start the next look. */
const workOrWait = Effect.fnUntraced(function* <E, R>(step: Step<E, R>, trigger: Trigger) {
  const { nextWake } = yield* Wakeup;
  const woken = yield* nextWake;
  const worked = yield* workOnce(step, trigger).pipe(
    Effect.catchCause((cause) => Effect.as(Effect.logError("Work failed", cause), false)),
  );

  yield* Metric.update(Metric.withAttributes(looks, { trigger, found: String(worked) }), 1);

  if (worked) {
    return "again" as const;
  }

  // Until a message arrives, or a second has passed, since a claim can also expire.
  return yield* Effect.raceFirst(
    Effect.as(woken, "wake" as const),
    Effect.as(Effect.sleep(Duration.seconds(1)), "timer" as const),
  );
});

/** Never ends. Run it more than once to work on several threads at a time. */
export const work = Effect.fnUntraced(function* <E, R>(step: Step<E, R>) {
  let trigger: Trigger = "again";

  while (true) {
    trigger = yield* workOrWait(step, trigger);
  }
});
