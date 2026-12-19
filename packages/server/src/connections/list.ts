import { Effect, Option } from "effect";

import type { Connection } from "@lumkin/api";
import { currentProvider, signInRefused } from "#model/models.ts";
import { connectedProviders, providerNames } from "#model/providers.ts";
import { Search } from "#search/search.ts";
import { Google } from "./google.ts";
import { providerName as parallelName } from "./parallel.ts";
import { Telegram } from "./telegram.ts";

const models = Effect.gen(function* () {
  const connected = yield* connectedProviders;
  const current = yield* currentProvider;
  const refused = yield* signInRefused();

  return connected.map((provider) => ({
    kind: "model" as const,
    provider,
    name: providerNames[provider],
    refused: refused && provider === current,
  }));
});

const search = Effect.map(
  Effect.flatMap(Search, ({ connected }) => connected),
  (connected) =>
    connected
      ? [{ kind: "search" as const, provider: "parallel", name: parallelName, refused: false }]
      : [],
);

const telegram = Effect.map(
  Effect.flatMap(Telegram, ({ bot }) => bot),
  Option.match({
    onNone: () => [],
    onSome: ({ username, started, refused }) =>
      started
        ? [{ kind: "telegram" as const, provider: "telegram", name: `@${username}`, refused }]
        : [],
  }),
);

const google = Effect.map(
  Effect.flatMap(Google, ({ accounts }) => accounts),
  (accounts) =>
    accounts.map((name) => ({
      kind: "google" as const,
      provider: "google",
      name,
      refused: false,
    })),
);

export const connections = Effect.fn("connections.list")(function* () {
  const found: ReadonlyArray<ReadonlyArray<typeof Connection.Type>> = yield* Effect.all([
    models,
    search,
    telegram,
    google,
  ]);

  return found.flat();
});
