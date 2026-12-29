import { Clock, Duration, Effect, Layer, Option, Queue, Schedule, Stream } from "effect";

import { sendInvitation } from "#calendar/invitations.ts";
import { Draining } from "#draining.ts";
import { EmailServices } from "#email/services.ts";
import { share } from "#sharing/share.ts";
import { Updates } from "#updates.ts";
import {
  type Action,
  closePast,
  finish,
  nextGoes,
  type Outcome,
  startSending,
  stuckSending,
} from "./actions.ts";

type Going = Effect.Success<ReturnType<typeof startSending>>[number];

const longestSleep = Duration.days(1);

type Email = Extract<Action, { readonly kind: "email" }>;

const sendEmail = Effect.fnUntraced(function* (
  action: Email,
  answered: { readonly choice: string; readonly resume: string } | undefined,
) {
  for (const service of yield* EmailServices) {
    const accounts = yield* service.accounts;

    if (accounts.some(({ account }) => account === action.account)) {
      return yield* service.send(action, answered);
    }
  }
  return {
    state: "failed",
    problem: `${action.account} isn't connected any more.`,
  } satisfies Outcome;
});

const carryOut = Effect.fn("held.carryOut")(function* ({
  id,
  threadId,
  action,
  answer,
  question,
}: Going) {
  const answered =
    answer === null || question === null ? undefined : { choice: answer, resume: question.resume };

  const sent = Effect.gen(function* () {
    switch (action.kind) {
      case "email":
        return yield* sendEmail(action, answered);
      case "invitation":
        return yield* sendInvitation(threadId, action);
      case "share":
        return yield* share(action, answer);
    }
  });

  yield* sent.pipe(
    Effect.catchDefect((defect) =>
      Effect.as(Effect.logError("Couldn't tell if it was sent", defect), {
        state: "unsure",
        problem: "Lumkin ran into a problem while sending it.",
      } satisfies Outcome),
    ),
    Effect.flatMap((outcome) => finish(id, outcome)),
  );
});

export const carryOutDue = Effect.fn("held.carryOutDue")(function* () {
  const { mustFinish } = yield* Draining;

  yield* mustFinish(
    Effect.flatMap(startSending(), (going) =>
      Effect.forEach(going, carryOut, { concurrency: "unbounded", discard: true }),
    ),
  );
});

export const settleInterrupted = Effect.fn("held.settleInterrupted")(function* () {
  yield* Effect.forEach(
    yield* stuckSending(),
    (id) => finish(id, { state: "unsure", problem: "Lumkin stopped while it was being sent." }),
    { discard: true },
  );
});

const loop = Effect.gen(function* () {
  const { listen } = yield* Updates;
  const updates = yield* listen("held");
  const changes = yield* Queue.sliding<void>(1);

  yield* updates.pipe(
    Stream.filter(({ type }) => type === "thread-changed"),
    Stream.runForEach(() => Queue.offer(changes, undefined)),
    Effect.forkScoped,
  );

  yield* settleInterrupted();

  while (true) {
    yield* closePast();
    yield* carryOutDue();

    const now = yield* Clock.currentTimeMillis;
    const due = Option.match(yield* nextGoes(), {
      onNone: () => longestSleep,
      onSome: (goesAt) => Duration.min(Duration.millis(goesAt - now), longestSleep),
    });

    yield* Effect.raceFirst(Effect.sleep(due), Queue.take(changes));
  }
}).pipe(Effect.scoped);

export const CarryOutHeld = Layer.effectDiscard(
  loop.pipe(
    Effect.catchCause((cause) => Effect.logWarning("Could not carry out what was held", cause)),
    Effect.repeat(Schedule.spaced(Duration.seconds(30))),
    Effect.forkScoped,
  ),
);
