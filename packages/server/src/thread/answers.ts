import { Effect, Option } from "effect";

import { connectedResult, type Provider, providerNames } from "#model/providers.ts";
import { Search } from "#search/search.ts";
import { changeSetting } from "#settings.ts";
import { Updates } from "#updates.ts";
import { acceptAsk, connectedAsks, declineAsk, switchAsked } from "./asks.ts";
import { threadChanged } from "./events.ts";
import { Wakeup } from "./wakeup.ts";

export const carryOn = Effect.fn("answers.carryOn")(function* (threadId: number) {
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
  yield* threadChanged(threadId);
});

export const decline = Effect.fn("answers.decline")(function* (
  threadId: number,
  toolCallIds: ReadonlyArray<string>,
) {
  const answered = yield* Effect.forEach(toolCallIds, (toolCallId) =>
    declineAsk(threadId, toolCallId),
  );

  if (!answered.includes(true)) {
    return false;
  }
  yield* carryOn(threadId);
  return true;
});

export const switchedResult = (provider: Provider, name: string | null) =>
  name === null
    ? `The owner switched you to their ${providerNames[provider]}.`
    : name === ""
      ? "The owner switched you back to the model you were connected with."
      : `The owner switched you to ${name}.`;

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
  yield* acceptAsk(threadId, toolCallId, switchedResult(provider, name));
  yield* carryOn(threadId);
  return true;
});

export const modelConnected = Effect.fn("answers.modelConnected")(function* (provider: Provider) {
  yield* changeSetting("model.provider", provider);
  const waited = yield* Effect.forEach(["model", "switch-model"] as const, (kind) =>
    connectedAsks(kind, { kind: "model", provider }, connectedResult(provider)),
  );

  yield* Effect.forEach(new Set(waited.flat()), threadChanged, { discard: true });
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
});

export const searchConnectedResult = "The owner turned on web search.";

export const searchConnected = Effect.fn("answers.searchConnected")(function* () {
  const waited = yield* connectedAsks("search", { kind: "search" }, searchConnectedResult);

  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  if (waited.length > 0) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* Effect.forEach(waited, threadChanged, { discard: true });
  }
});

export const useFreeSearch = Effect.fn("answers.useFreeSearch")(function* () {
  yield* Effect.flatMap(Search, ({ allowFree }) => allowFree);
  yield* searchConnected();
});
