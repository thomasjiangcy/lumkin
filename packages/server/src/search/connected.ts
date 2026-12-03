import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Parallel } from "#connections/parallel.ts";
import { parallel } from "./parallel.ts";
import { Search, SearchFailed } from "./search.ts";

/** Searching with whichever provider is connected. `parallelUrl` is where Parallel's API is, given for tests. */
export const layer = (parallelUrl = "https://api.parallel.ai") =>
  Layer.effect(
    Search,
    Effect.gen(function* () {
      const { key } = yield* Parallel;
      const client = yield* HttpClient.HttpClient;
      // Lumkin's own fault if it can't tell.
      const connected = Effect.orDie(key);

      return Search.of({
        connected: Effect.map(connected, Option.isSome),
        search: (request) =>
          Effect.flatMap(
            connected,
            Option.match({
              onNone: () =>
                Effect.fail(new SearchFailed({ message: "No search provider is connected yet." })),
              onSome: (key) => parallel(parallelUrl, key)(request),
            }),
          ).pipe(Effect.provideService(HttpClient.HttpClient, client)),
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Searching with Parallel's API itself. */
export const ConnectedSearch = layer();
