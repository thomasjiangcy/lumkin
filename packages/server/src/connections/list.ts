import { Effect, Option } from "effect";

import type { Connection } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import { currentProvider, refusedProvider } from "#model/models.ts";
import { connectedProviders } from "#model/providers.ts";
import { Search } from "#search/search.ts";
import { sharedSetting } from "#control/settings.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { pairedBot } from "#telegram/pairing.ts";
import { Google } from "./google.ts";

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

const telegram = Effect.gen(function* () {
  const bot = yield* pairedBot;
  const canReconnect = yield* isOperator;

  return Option.toArray(bot).map(({ username, refused }) => ({
    kind: "telegram" as const,
    account: username,
    canReconnect,
    refused,
  }));
});

const google = Effect.map(
  Effect.flatMap(Google, ({ accounts }) => accounts),
  (accounts) =>
    accounts.map((account) => ({
      kind: "google" as const,
      account,
      refused: false,
    })),
);

const transcription = Effect.gen(function* () {
  if (!(yield* isOperator)) {
    return [];
  }
  const provider = yield* sharedSetting("transcription.provider");
  const problem = yield* Effect.flatMap(TranscriptionProblem, ({ current }) => current);

  return Option.toArray(provider).map((provider) => ({
    kind: "transcription" as const,
    provider,
    problem: Option.getOrNull(problem),
  }));
});

export const connections = Effect.fn("connections.list")(function* () {
  const found: ReadonlyArray<ReadonlyArray<typeof Connection.Type>> = yield* Effect.all([
    models,
    search,
    telegram,
    google,
    transcription,
  ]);

  return found.flat();
});
