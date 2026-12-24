import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import type { Connector } from "#connections/connectors.ts";
import { updateSetting } from "#settings.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { currentProvider, Models, refusedProvider } from "./models.ts";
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

const status = Effect.gen(function* () {
  const current = yield* currentProvider;
  const refused = yield* refusedProvider();

  return (yield* connectedProviders).map((provider) => ({
    kind: "model" as const,
    provider,
    refused: provider === refused && provider === current,
  }));
}).pipe(Effect.orDie);

const connected = Effect.gen(function* () {
  return yield* Effect.forEach(yield* connectedProviders, (provider) =>
    Effect.map(nextWithout(provider), (next) => ({ kind: "model" as const, provider, ...next })),
  );
}).pipe(Effect.orDie);

export const connectedResult = (provider: Provider) =>
  `The owner connected their ${providerNames[provider]}, which you think with from now on.`;

export const modelConnected = Effect.fn("model.connector.connected")(function* (
  provider: Provider,
) {
  yield* updateSetting("model.provider", provider);
  const waited = yield* Effect.forEach(["model", "switch-model"] as const, (kind) =>
    connectedAsks(kind, { kind: "model", provider }, connectedResult(provider)),
  );

  yield* Effect.forEach(new Set(waited.flat()), threadChanged, { discard: true });
  yield* Effect.flatMap(Updates, ({ send }) => send({ type: "connections-changed" }));
  yield* Effect.flatMap(Wakeup, ({ wake }) => wake);
});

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
    status: Effect.provide(status, context),
    connected: Effect.provide(connected, context),
    disconnect: (account) => Effect.provide(disconnect(account), context),
  }),
);
