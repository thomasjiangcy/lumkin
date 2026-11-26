import { Cause, Duration, Effect, Exit, Option } from "effect";
import { SqlClient } from "effect/sql";

import { type Claim, claimConversation, claimLasts, releaseClaim, renewClaim } from "./claims.ts";
import { appendEvent, turnFinished } from "./events.ts";
import { takeInputs, waitingInputs } from "./inbox.ts";
import { Wakeup } from "./wakeup.ts";

/** "done" or "failed" ends the turn, unless more input is waiting. */
export type Step<E, R> = (claim: Claim) => Effect.Effect<"continue" | "done" | "failed", E, R>;

// One transaction, so that an input cannot arrive between checking and finishing.
const finishTurn = Effect.fn("worker.finishTurn")(function* (
  claim: Claim,
  reason: "done" | "failed",
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      const waiting = yield* waitingInputs(claim.conversationId);

      if (waiting.length === 0) {
        yield* appendEvent(claim, { type: turnFinished, data: { reason } });
      }
    }),
  );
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

/** Returns whether there was anything to do. */
const workOnce = <E, R>(step: Step<E, R>) =>
  Effect.acquireUseRelease(
    claimConversation(),
    Option.match({
      onNone: () => Effect.succeed(false),
      onSome: (claim) =>
        // A lost claim stops the step, because another worker may have started it again.
        Effect.raceFirst(runIteration(claim, step), keepRenewing(claim)).pipe(Effect.as(true)),
    }),
    (claim, exit) =>
      // After a failure the claim is left to expire, so that the step is not retried at once.
      Option.isSome(claim) && (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause))
        ? releaseClaim(claim.value)
        : Effect.void,
  );

const workOrWait = Effect.fnUntraced(function* <E, R>(step: Step<E, R>) {
  const { nextWake } = yield* Wakeup;
  const woken = yield* nextWake;
  const worked = yield* workOnce(step).pipe(
    Effect.catchCause((cause) => Effect.as(Effect.logError("Work failed", cause), false)),
  );

  if (!worked) {
    // Until a message arrives, or a second has passed, since a claim can also expire.
    yield* Effect.raceFirst(woken, Effect.sleep(Duration.seconds(1)));
  }
});

/** Never ends. Run it more than once to work on several conversations at a time. */
export const work = <E, R>(step: Step<E, R>) => Effect.forever(workOrWait(step));
