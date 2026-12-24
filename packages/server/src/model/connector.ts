import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { Connector } from "#connections/connectors.ts";
import { updateSetting } from "#settings.ts";
import { Updates } from "#updates.ts";
import { currentProvider, Models } from "./models.ts";
import {
  connectedProviders,
  forgetProvider,
  type ModelConnections,
  type Provider,
  providerNames,
} from "./providers.ts";

const nextWithout = Effect.fnUntraced(function* (provider: Provider) {
  const current = yield* currentProvider;
  const others = (yield* connectedProviders).filter((other) => other !== provider);
  const inUse = provider === current;

  return { inUse, next: (inUse ? others[0] : current) ?? null };
});

const connected = Effect.gen(function* () {
  return yield* Effect.forEach(yield* connectedProviders, (provider) =>
    Effect.map(nextWithout(provider), (next) => ({ kind: "model" as const, provider, ...next })),
  );
}).pipe(Effect.orDie);

export const disconnectedResult = (provider: Provider) =>
  `The owner disconnected their ${providerNames[provider]}.`;

const disconnect = Effect.fn("model.connector.disconnect")(function* (account: string) {
  const provider = (yield* connectedProviders).find((each) => each === account);

  if (provider === undefined) {
    return { result: `${account} was already disconnected.` };
  }
  const { inUse, next } = yield* nextWithout(provider);

  if (inUse && next !== null) {
    yield* updateSetting("model.provider", next);
  }
  yield* forgetProvider(provider);

  return { result: disconnectedResult(provider) };
}, Effect.orDie);

export const modelConnector = Effect.map(
  Effect.context<Models | ModelConnections | SqlClient.SqlClient | Updates>(),
  (context): Connector => ({
    name: "model",
    about:
      '"model" is a provider to think with, such as their ChatGPT or Claude plan: once connected, you think with it. To switch to one already connected, change the model.provider setting instead.',
    connected: Effect.provide(connected, context),
    disconnect: (account) => Effect.provide(disconnect(account), context),
  }),
);
