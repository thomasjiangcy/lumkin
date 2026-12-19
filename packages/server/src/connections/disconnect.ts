import { Effect, Option } from "effect";

import type { Disconnecting } from "@lumkin/api";
import { McpServers } from "#mcp/servers.ts";
import { currentProvider } from "#model/models.ts";
import {
  connectedProviders,
  forgetProvider,
  type Provider,
  providerNames,
} from "#model/providers.ts";
import { changeSetting } from "#settings.ts";
import { carryOn } from "#thread/answers.ts";
import { acceptAsk, disconnectAsked } from "#thread/asks.ts";
import { Updates } from "#updates.ts";
import { Google } from "./google.ts";
import { Parallel } from "./parallel.ts";

export const withoutProvider = Effect.fn("disconnect.withoutProvider")(function* (
  provider: Provider,
) {
  const current = yield* currentProvider;
  const others = (yield* connectedProviders).filter((other) => other !== provider);
  const inUse = provider === current;

  return { inUse, next: (inUse ? others[0] : current) ?? null };
});

const forget = Effect.fn("disconnect.forget")(function* (from: typeof Disconnecting.Type) {
  switch (from.kind) {
    case "google":
      yield* Effect.flatMap(Google, ({ disconnect }) => disconnect(from.account));
      return yield* Effect.flatMap(McpServers, ({ signOut }) => signOut(from.account));
    case "model": {
      const { inUse, next } = yield* withoutProvider(from.provider);

      if (inUse && next !== null) {
        yield* changeSetting("model.provider", next);
      }
      return yield* forgetProvider(from.provider);
    }
    case "search":
      return yield* Effect.flatMap(Parallel, ({ forget }) => forget);
  }
});

export const disconnectedResult = (from: typeof Disconnecting.Type) => {
  switch (from.kind) {
    case "google":
      return `The owner disconnected ${from.account}, so you can't use it anymore.`;
    case "model":
      return `The owner disconnected their ${providerNames[from.provider]}.`;
    case "search":
      return "The owner disconnected web search. Searching asks them to connect it again.";
  }
};

export const disconnect = Effect.fn("disconnect.accept")(function* (
  threadId: number,
  toolCallId: string,
) {
  const from = yield* disconnectAsked(threadId, toolCallId);

  if (Option.isNone(from)) {
    return false;
  }
  yield* forget(from.value);
  yield* acceptAsk(threadId, toolCallId, disconnectedResult(from.value));
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  yield* carryOn(threadId);
  return true;
});
