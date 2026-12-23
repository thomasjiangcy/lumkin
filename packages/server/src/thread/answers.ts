import { Effect, Option } from "effect";

import { connectedResult, type Provider, providerNames } from "#model/providers.ts";
import { Search } from "#search/search.ts";
import { updateSetting } from "#settings.ts";
import { Updates } from "#updates.ts";
import { acceptAsk, connectedAsks, declineAsk, switchAsked } from "./asks.ts";
import { threadChanged } from "./events.ts";
import { Wakeup } from "./wakeup.ts";

export const carryOn = Effect.fn("answers.carryOn")(function* (threadId: string) {
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
  yield* threadChanged(threadId);
});

export const decline = Effect.fn("answers.decline")(function* (
  threadId: string,
  toolCallId: string,
) {
  if (!(yield* declineAsk(threadId, toolCallId))) {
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
  threadId: string,
  toolCallId: string,
) {
  const switchTo = yield* switchAsked(threadId, toolCallId);

  if (Option.isNone(switchTo)) {
    return false;
  }
  const { provider, name } = switchTo.value;

  yield* Effect.orDie(
    name === null ? updateSetting("model.provider", provider) : updateSetting("model.name", name),
  );
  yield* acceptAsk(threadId, toolCallId, switchedResult(provider, name));
  yield* carryOn(threadId);
  return true;
});

export const modelConnected = Effect.fn("answers.modelConnected")(function* (provider: Provider) {
  yield* updateSetting("model.provider", provider);
  const waited = yield* Effect.forEach(["model", "switch-model"] as const, (kind) =>
    connectedAsks(kind, { kind: "model", provider }, connectedResult(provider)),
  );

  yield* Effect.forEach(new Set(waited.flat()), threadChanged, { discard: true });
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
});

export const searchConnectedResult = "The owner turned on web search.";

const nowConnected = Effect.fnUntraced(function* (
  kind: "search" | "transcription",
  result: string,
) {
  const waited = yield* connectedAsks(kind, { kind }, result);

  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  if (waited.length > 0) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* Effect.forEach(waited, threadChanged, { discard: true });
  }
});

export const searchConnected = Effect.fn("answers.searchConnected")(() =>
  nowConnected("search", searchConnectedResult),
);

export const transcriptionConnected = Effect.fn("answers.transcriptionConnected")(() =>
  nowConnected(
    "transcription",
    "The owner connected Cloudflare, which turns audio into text for them and anyone they've invited.",
  ),
);

export const transcriptionOnServer = Effect.fn("answers.transcriptionOnServer")(() =>
  nowConnected(
    "transcription",
    "The owner chose to transcribe audio on this server, for them and anyone they've invited.",
  ),
);

export const useFreeSearch = Effect.fn("answers.useFreeSearch")(function* () {
  yield* Effect.flatMap(Search, ({ allowFree }) => allowFree);
  yield* searchConnected();
});
