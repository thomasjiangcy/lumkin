import { Effect, Option } from "effect";

import type { Connected } from "@lumkin/api/providers.ts";
import { connectedResult, type Provider, providerNames } from "#model/providers.ts";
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
  result?: string,
) {
  if (!(yield* declineAsk(threadId, toolCallId, result))) {
    return false;
  }
  yield* carryOn(threadId);
  return true;
});

export const closedResult = "You closed this card.";

export const closeAsk = (threadId: string, toolCallId: string) =>
  decline(threadId, toolCallId, closedResult);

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

export const searchConnectedResult =
  "The owner connected their Parallel account, so you can search the web more.";

export const nowConnected = Effect.fnUntraced(function* (
  connected: typeof Connected.Type,
  result: string,
) {
  const waited = yield* connectedAsks(connected.kind, connected, result);

  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  if (waited.length > 0) {
    yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
    yield* Effect.forEach(waited, threadChanged, { discard: true });
  }
});

export const searchConnected = Effect.fn("answers.searchConnected")(() =>
  nowConnected({ kind: "search" }, searchConnectedResult),
);

export const transcriptionConnected = Effect.fn("answers.transcriptionConnected")(() =>
  nowConnected(
    { kind: "transcription" },
    "The owner connected Cloudflare, which turns audio into text for them and anyone they've invited.",
  ),
);

export const transcribingLocally = Effect.fn("answers.transcribingLocally")(() =>
  nowConnected(
    { kind: "transcription" },
    "The owner chose to transcribe audio on this server, for them and anyone they've invited.",
  ),
);
