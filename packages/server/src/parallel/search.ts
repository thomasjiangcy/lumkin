import { Effect, Layer, Option } from "effect";

import { Parallel } from "#connections/parallel.ts";
import { SearchProvider } from "#search/search.ts";

export const connectedResult =
  "The owner connected their Parallel account, so you can search the web more.";

export const ParallelSearch = Layer.effect(
  SearchProvider,
  Effect.map(Parallel, ({ key, search, forget }) => ({
    name: "Parallel",
    search,
    hasKey: Effect.map(Effect.orDie(key), Option.isSome),
    forget: Effect.orDie(forget),
  })),
);
