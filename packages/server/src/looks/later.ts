import { Clock, Effect, Option } from "effect";

import {
  CantAutomate,
  cancelTimeToLook,
  createTimeToLook,
  holdMessage,
  ownersZone,
} from "#automations/automations.ts";
import { lookIn } from "./looks.ts";
import { nextSetTime } from "./times.ts";

const thisLook = Effect.fnUntraced(function* (threadId: string) {
  return yield* Option.match(yield* lookIn(threadId), {
    onNone: () => Effect.fail(new CantAutomate({ why: "This works only while you look." })),
    onSome: Effect.succeed,
  });
});

export const holdUntilNext = Effect.fn("looks.holdUntilNext")(function* (
  threadId: string,
  message: string,
) {
  const { home } = yield* thisLook(threadId);
  const now = yield* Clock.currentTimeMillis;

  return yield* holdMessage(home, message, nextSetTime(now, yield* ownersZone));
});

export const lookAgainAt = Effect.fn("looks.lookAgainAt")(function* (
  threadId: string,
  at: string,
  why: string,
) {
  const { home, name } = yield* thisLook(threadId);

  return yield* createTimeToLook(home, { name, instructions: why, at });
});

export const cancelLookAgain = Effect.fn("looks.cancelLookAgain")(function* (
  threadId: string,
  id: string,
) {
  const { home } = yield* thisLook(threadId);

  yield* cancelTimeToLook(home, id);
});
