import { Cause, Clock, Deferred, Duration, Effect, Exit, Metric, Option, Predicate } from "effect";
import { SqlClient } from "effect/sql";

import { turnFinished } from "@lumkin/api/events.ts";
import { failureTold, recordFailure, waitingFailures } from "#automations/failures.ts";
import { messageSent, waitingMessages } from "#automations/messages.ts";
import { endBuildTurn, nookMessageSent, waitingFromNooks } from "#nooks/builds.ts";
import { takeSettled } from "#held/actions.ts";
import { Draining } from "#draining.ts";
import { isQuiet, settledResult } from "#held/told.ts";
import { type Claim, claimLasts, nextExpiry, renewClaim } from "./claims.ts";
import { takeAnswered } from "./asks.ts";
import { callsPending } from "./calls.ts";
import {
  appendInTransaction,
  eventsSinceResponse,
  lastEvent,
  threadChanged,
  unansweredInputs,
} from "./events.ts";
import { copyAttachments } from "./attachments.ts";
import { ownMessageSent, waitingOwnMessages } from "./own-messages.ts";
import { takeInputs, waitingInputs } from "./queue.ts";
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
      const waiting = yield* waitingInputs(claim.threadId);

      if (waiting.length > 0) {
        return false;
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

const deliverAnswers = Effect.fn("worker.deliverAnswers")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const delivered = yield* sql.withTransaction(
    Effect.gen(function* () {
      const events = yield* eventsSinceResponse(claim.threadId);
      const last = events.at(-1);

      if (callsPending(events)) {
        return { answered: 0, quiet: false };
      }
      const answered = yield* takeAnswered(claim.threadId);

      for (const ask of answered) {
        yield* appendInTransaction(claim, {
          type: "answered",
          data:
            ask.answer === "declined"
              ? {
                  toolCallId: ask.toolCallId,
                  answer: ask.answer,
                  ...(ask.result === null ? {} : { result: ask.result }),
                }
              : {
                  toolCallId: ask.toolCallId,
                  answer: ask.answer,
                  result: ask.result,
                  ...(ask.connected === null ? {} : { connected: ask.connected }),
                },
        });
      }

      const settled = yield* takeSettled(claim.threadId);

      for (const held of settled) {
        yield* appendInTransaction(claim, {
          type: "answered",
          data: {
            toolCallId: held.toolCallId,
            answer: "settled",
            result: settledResult(held),
          },
        });
      }

      const count = answered.length + settled.length;
      const betweenTurns = last === undefined || last.type === turnFinished;
      const quiet =
        count > 0 &&
        betweenTurns &&
        answered.every(({ answer }) => answer === "declined") &&
        settled.every(isQuiet) &&
        (yield* waitingInputs(claim.threadId)).length === 0;

      if (quiet) {
        yield* appendInTransaction(claim, { type: turnFinished, data: { reason: "done" } });
      }

      return { answered: count, quiet };
    }),
  );

  if (delivered.answered > 0) {
    yield* threadChanged(claim.threadId);
  }

  return delivered.quiet;
});

const deliverMessages = Effect.fn("worker.deliverMessages")(function* (claim: Claim) {
  const sql = yield* SqlClient.SqlClient;

  const delivered = yield* sql.withTransaction(
    Effect.gen(function* () {
      const last = yield* lastEvent(claim.threadId);

      if (last !== undefined && last.type !== turnFinished) {
        return { count: 0, quiet: false };
      }
      const messages = yield* waitingMessages(claim.threadId);
      const failures = yield* waitingFailures(claim.threadId);
      const fromNooks = yield* waitingFromNooks(claim.threadId);
      const own = yield* waitingOwnMessages(claim.threadId);

      for (const {
        toolCallId,
        runId,
        automationId,
        name,
        runThreadId,
        text,
        about,
        card,
      } of messages) {
        const sent = yield* appendInTransaction(claim, {
          type: "sent",
          data: {
            automationId,
            ...(name === null ? {} : { name }),
            ...(runThreadId === null ? {} : { runThreadId }),
            ...(about === null ? {} : { event: about }),
            ...(card === null ? {} : { card }),
            content: text === "" ? [] : [{ type: "text", text }],
          },
        });
        yield* messageSent(runId, toolCallId, sent.id);
      }
      for (const { runId, error, lentBy, ...run } of failures) {
        const why = error === null ? {} : { error };

        const told = yield* appendInTransaction(claim, {
          type: "run-failed",
          data: { ...run, ...(lentBy === null ? why : { lent: { by: lentBy, ...why } }) },
        });
        yield* failureTold(runId, told.id);
      }
      for (const { seq, text, error, ...nook } of fromNooks) {
        const sent = yield* appendInTransaction(claim, {
          type: "sent",
          data: {
            nook: { ...nook, ...(error === null ? {} : { error }) },
            content: text === "" ? [] : [{ type: "text", text }],
          },
        });
        yield* nookMessageSent(seq, sent.id);
      }
      for (const { seq, text } of own) {
        const sent = yield* appendInTransaction(claim, {
          type: "sent",
          data: { content: [{ type: "text", text }] },
        });
        yield* ownMessageSent(seq, sent.id);
      }

      const count = messages.length + failures.length + fromNooks.length + own.length;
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
  if ((yield* deliverAnswers(claim)) || (yield* deliverMessages(claim))) {
    return;
  }

  yield* transcribeWaiting(claim.threadId);
  yield* takeInputs(claim);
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

const workOnce = <E, R>(step: Step<E, R>, ready: Effect.Effect<boolean>, trigger: Trigger) =>
  Effect.acquireUseRelease(
    untraced(Effect.flatMap(ready, (yes) => (yes ? takeThread() : Effect.succeedNone))),
    Option.match({
      onNone: () => Effect.succeed(false),
      onSome: ({ claim, stopped }) =>
        Effect.raceFirst(runWithRetries(claim, step), keepRenewing(claim)).pipe(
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
    (held, exit) => (Option.isSome(held) ? letGo(held.value, exit) : Effect.void),
  );

const workOrWait = Effect.fnUntraced(function* <E, R>(
  step: Step<E, R>,
  ready: Effect.Effect<boolean>,
  trigger: Trigger,
) {
  const { nextWake } = yield* Wakeup;
  const draining = yield* Draining;
  const takes = Effect.flatMap(draining.begun, (begun) => (begun ? Effect.succeed(false) : ready));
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
