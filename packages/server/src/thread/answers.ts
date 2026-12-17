import { Effect, Option } from "effect";

import { Parallel } from "#connections/parallel.ts";
import { changeSetting } from "#settings.ts";
import { Updates } from "#updates.ts";
import { answerAsks, answerSwitch, closeAsks, switchAsked } from "./asks.ts";
import { threadChanged } from "./events.ts";
import { Wakeup } from "./wakeup.ts";

const carryOn = Effect.fn("answers.carryOn")(function* (threadId: number) {
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
  yield* threadChanged(threadId);
});

export const decline = Effect.fn("answers.decline")(function* (
  threadId: number,
  toolCallIds: ReadonlyArray<string>,
) {
  const answered = yield* Effect.forEach(toolCallIds, (toolCallId) =>
    answerAsks(threadId, "declined", toolCallId),
  );

  if (!answered.includes(true)) {
    return false;
  }
  yield* carryOn(threadId);
  return true;
});

export const switchModel = Effect.fn("answers.switchModel")(function* (
  threadId: number,
  toolCallId: string,
) {
  const switchTo = yield* switchAsked(threadId, toolCallId);

  if (Option.isNone(switchTo)) {
    return false;
  }
  const { provider, name } = switchTo.value;

  yield* Effect.orDie(
    name === null ? changeSetting("model.provider", provider) : changeSetting("model.name", name),
  );
  yield* answerSwitch(threadId, toolCallId);
  yield* carryOn(threadId);
  return true;
});

export const searchConnected = Effect.fn("answers.searchConnected")(function* () {
  const waited = yield* closeAsks("search");

  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  if (waited.length > 0) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* Effect.forEach(waited, threadChanged, { discard: true });
  }
});

export const useFreeSearch = Effect.fn("answers.useFreeSearch")(function* () {
  yield* Effect.orDie(Effect.flatMap(Parallel, ({ saveFree }) => saveFree({ ranOut: false })));
  yield* searchConnected();
});
