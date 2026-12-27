import { Clock, Effect, Option } from "effect";

import {
  CantAutomate,
  isForLooks,
  keptAutomations,
  remove,
  save,
  timeFrom,
} from "#automations/automations.ts";
import { ownersZone } from "#settings.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import { lookIn } from "./looks.ts";
import { nextSetTime } from "./times.ts";

const mostTimes = 20;
const byItself = { readOnly: true, madeBy: "lumkin" } as const;

const thisLook = Effect.fnUntraced(function* (threadId: string) {
  return yield* Option.match(yield* lookIn(threadId), {
    onNone: () => Effect.fail(new CantAutomate({ why: "This works only while you look." })),
    onSome: Effect.succeed,
  });
});

const timesToLook = Effect.fnUntraced(function* (home: string) {
  const now = yield* Clock.currentTimeMillis;
  const grouped = inGroup(yield* kindOf(home));

  return (yield* keptAutomations()).filter(
    (automation) =>
      isForLooks(automation) &&
      (grouped ? automation.threadId === home : automation.private) &&
      automation.instructions !== null &&
      automation.enabledAt !== null &&
      automation.trigger.kind === "time" &&
      automation.trigger.start > now,
  );
});

export const holdUntilNext = Effect.fn("looks.holdUntilNext")(function* (
  threadId: string,
  message: string,
) {
  const { home } = yield* thisLook(threadId);
  const now = yield* Clock.currentTimeMillis;

  return yield* save(
    home,
    { name: null, instructions: null, message, ...byItself },
    { kind: "time", start: nextSetTime(now, yield* ownersZone) },
  );
});

export const lookAgainAt = Effect.fn("looks.lookAgainAt")(function* (
  threadId: string,
  at: string,
  why: string,
) {
  const { home, name } = yield* thisLook(threadId);

  if ((yield* timesToLook(home)).length >= mostTimes) {
    return yield* new CantAutomate({
      why: `You've already set ${mostTimes} times to look again. Cancel one first.`,
    });
  }

  return yield* save(
    home,
    { name, instructions: why, message: null, ...byItself },
    { kind: "time", start: yield* timeFrom(home, at) },
  );
});

export const cancelLookAgain = Effect.fn("looks.cancelLookAgain")(function* (
  threadId: string,
  id: string,
) {
  const { home } = yield* thisLook(threadId);
  const all = yield* timesToLook(home);

  if (!all.some((each) => each.id === id)) {
    return yield* new CantAutomate({
      why: `There's no such time to look again. There's ${all.map((each) => each.id).join(", ") || "nothing"}.`,
    });
  }
  yield* remove(id);
});
