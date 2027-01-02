import { Effect } from "effect";

import type { Connector } from "#connections/connectors.ts";
import { type CheckNeeds, updateSetting } from "#settings.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { sendFirstMessage } from "#thread/first-message.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { currentProvider, refusedProvider } from "./models.ts";
import { connectedProviders, forgetProvider, type Provider, providerNames } from "./providers.ts";

const nextWithout = Effect.fnUntraced(function* (provider: Provider) {
  const current = yield* currentProvider;
  const others = (yield* connectedProviders).filter((other) => other !== provider);
  const inUse = provider === current;

  return { inUse, next: (inUse ? others[0] : current) ?? null };
});

const connections = Effect.gen(function* () {
  const current = yield* currentProvider;
  const refused = yield* refusedProvider();

  return yield* Effect.forEach(yield* connectedProviders, (provider) =>
    Effect.map(nextWithout(provider), (next) => ({
      kind: "model" as const,
      provider,
      refused: provider === refused && provider === current,
      ...next,
    })),
  );
}).pipe(Effect.orDie);

export const connectedResult = (provider: Provider, staysOn?: Provider) =>
  staysOn === undefined
    ? `The owner connected their ${providerNames[provider]}, which you think with from now on.`
    : `The owner connected their ${providerNames[provider]}. You still think with their ${providerNames[staysOn]}. If they want you to think with the new one, set model.provider to ${provider}.`;

const working = Effect.gen(function* () {
  const current = yield* currentProvider;

  return current === (yield* refusedProvider()) ? undefined : current;
});

export const modelConnected = Effect.fn("model.connector.connected")(function* (
  provider: Provider,
) {
  const current = yield* working;
  const staysOn = current === provider ? undefined : current;

  if (staysOn === undefined) {
    yield* updateSetting("model.provider", provider);
  }
  yield* sendFirstMessage();
  const waited = yield* Effect.forEach(
    staysOn === undefined ? (["model", "switch-model"] as const) : (["model"] as const),
    (kind) => connectedAsks(kind, { kind: "model", provider }, connectedResult(provider, staysOn)),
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
  Effect.context<CheckNeeds | Updates>(),
  (context): Connector => ({
    name: "model",
    about: `"model" is a provider to think with, such as their ChatGPT or Claude plan. You think with the first one they connect, and connecting another doesn't change that. To switch to one that's connected, change the model.provider setting instead.`,
    connections: Effect.provide(connections, context),
    disconnect: (account) => Effect.provide(disconnect(account), context),
  }),
);
