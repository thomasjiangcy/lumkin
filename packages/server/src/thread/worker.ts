import { Cause, Clock, Deferred, Duration, Effect, Exit, Metric, Option, Predicate } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { recordFailure } from "#automations/failures.ts";
import { endBuildTurn } from "#nooks/builds.ts";
import { sendUntoldResults } from "#nooks/untold.ts";
import { Draining } from "#draining.ts";
import { type Claim, claimLasts, nextExpiry, renewClaim } from "./claims.ts";
import { appendInTransaction, threadChanged, unansweredInputs } from "./events.ts";
import { copyAttachments } from "./attachments.ts";
import { keepsTurnOpen, takeFromQueue } from "./queue.ts";
import { transcribeWaiting } from "./recordings.ts";
import { letGo, takeThread } from "./stops.ts";
import { Wakeup } from "./wakeup.ts";

export type Step<E, R> = (claim: Claim) => Effect.Effect<"continue" | "done" | "failed", E, R>;

const finishTurn = Effect.fn("worker.finishTurn")(function* (
  claim: Claim,
  reason: "done" | "failed",
) {
  const sql = yield* SqlClient.SqlClient;

  const finished = yield* sql.withTransaction(
    Effect.gen(function* () {
      if (yield* keepsTurnOpen(claim.threadId)) {
        return false;
      }
      if (reason === "failed") {
        yield* sendUntoldResults(claim);
      }
      yield* appendInTransaction(claim, { type: turnFinished, data: { reason } });

      if (reason === "failed") {
        yield* recordFailure(claim.threadId);
      }
      yield* endBuildTurn(claim.threadId);

      return true;
    }),
  );

  if (finished) {
    yield* threadChanged(claim.threadId);
  }
});

export const runIteration = Effect.fn("worker.iteration")(function* <E, R>(
  claim: Claim,
  step: Step<E, R>,
) {
  const taken = yield* takeFromQueue(claim, { transcribed: false });

  if (taken.turnIsOver) {
    return;
  }
  if (taken.awaitsTranscript) {
    yield* transcribeWaiting(claim.threadId);

    if ((yield* takeFromQueue(claim, { transcribed: true })).turnIsOver) {
      return;
    }
  }
  yield* copyAttachments(claim.threadId, yield* unansweredInputs(claim.threadId));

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

type Takes = "everything" | "what needs no model" | "nothing";

const take = Effect.fnUntraced(function* (takes: Takes) {
  if (takes === "nothing") {
    return Option.none();
  }
  const withModel = takes === "everything";

  return Option.map(yield* takeThread(withModel), (held) => ({ ...held, held, withModel }));
});

const workOnce = <E, R>(step: Step<E, R>, takes: Effect.Effect<Takes>, trigger: Trigger) =>
  Effect.acquireUseRelease(
    untraced(Effect.flatMap(takes, take)),
    Option.match({
      onNone: () => Effect.succeed(false),
      onSome: ({ claim, stopped, withModel }) =>
        Effect.raceFirst(
          withModel
            ? runWithRetries(claim, step)
            : takeFromQueue(claim, { transcribed: false, withModel }),
          keepRenewing(claim),
        ).pipe(
          Effect.raceFirst(Deferred.await(stopped)),
          Effect.as(true),
          Effect.withSpan("worker.work", {
            attributes: {
              "gen_ai.conversation.id": claim.threadId,
              "worker.trigger": trigger,
            },
          }),
          (working) => Effect.flatMap(Draining, ({ step }) => step(working)),
        ),
    }),
    (taken, exit) => (Option.isSome(taken) ? letGo(taken.value.held, exit) : Effect.void),
  );

const workOrWait = Effect.fnUntraced(function* <E, R>(
  step: Step<E, R>,
  ready: Effect.Effect<boolean>,
  trigger: Trigger,
) {
  const { nextWake } = yield* Wakeup;
  const draining = yield* Draining;
  const takes = Effect.gen(function* () {
    if (yield* draining.begun) {
      return "nothing";
    }
    return (yield* ready) ? "everything" : "what needs no model";
  });
  const woken = yield* nextWake;
  const lookedAt = yield* Clock.currentTimeMillis;
  const worked = yield* workOnce(step, takes, trigger).pipe(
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
