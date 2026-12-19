import { Effect, Option } from "effect";

import type { Connection } from "@lumkin/api";
import { currentProvider, refusedProvider } from "#model/models.ts";
import { connectedProviders } from "#model/providers.ts";
import { Search } from "#search/search.ts";
import { Google } from "./google.ts";
import { Telegram } from "./telegram.ts";

const models = Effect.gen(function* () {
  const connected = yield* connectedProviders;
  const current = yield* currentProvider;
  const refused = yield* refusedProvider();

  return connected.map((provider) => ({
    kind: "model" as const,
    provider,
    refused: provider === refused && provider === current,
  }));
});

const search = Effect.map(
  Effect.flatMap(Search, ({ connected }) => connected),
  (connected) => (connected ? [{ kind: "search" as const, refused: false }] : []),
);

const telegram = Effect.map(
  Effect.flatMap(Telegram, ({ bot }) => bot),
  Option.match({
    onNone: () => [],
    onSome: ({ username, started, refused }) =>
      started ? [{ kind: "telegram" as const, account: username, refused }] : [],
  }),
);

const google = Effect.map(
  Effect.flatMap(Google, ({ accounts }) => accounts),
  (accounts) =>
    accounts.map((account) => ({
      kind: "google" as const,
      account,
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
