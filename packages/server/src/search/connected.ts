import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { SqlClient } from "effect/sql";

import { Parallel } from "#connections/parallel.ts";
import { readSettings } from "#settings.ts";
import { freeSearch } from "./free.ts";
import { parallel } from "./parallel.ts";
import { Search, SearchFailed } from "./search.ts";

export const turnedOffMessage =
  "The owner turned web search off. Answer without it. They can turn it back on by asking you to.";

export const layerAt = (
  parallelUrl = "https://api.parallel.ai",
  freeUrl = "https://mcp.parallel.ai/mcp",
) =>
  Layer.effect(
    Search,
    Effect.gen(function* () {
      const connection = yield* Parallel;
      const client = yield* HttpClient.HttpClient;
      const sql = yield* SqlClient.SqlClient;
      const free = yield* freeSearch(freeUrl);

      return Search.of({
        connected: Effect.map(Effect.orDie(connection.key), Option.isSome),
        search: (request) =>
          Effect.gen(function* () {
            const { "search.enabled": enabled } = yield* Effect.orDie(readSettings());

            if (!enabled) {
              return yield* new SearchFailed({ message: turnedOffMessage });
            }
            const key = yield* Effect.orDie(connection.key);

            return yield* Option.isNone(key)
              ? free(request)
              : parallel(
                  parallelUrl,
                  key.value,
                )(request).pipe(
                  Effect.catchTag("KeyRefused", () =>
                    Effect.andThen(
                      Effect.logWarning("Parallel refused the key, so this search was a free one."),
                      free(request),
                    ),
                  ),
                );
          }).pipe(
            Effect.provideService(HttpClient.HttpClient, client),
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        checkParallel: (key) =>
          parallel(
            parallelUrl,
            key,
          )({ objective: "Check that the key works.", queries: ["Lumkin"] }).pipe(
            Effect.asVoid,
            Effect.provideService(HttpClient.HttpClient, client),
          ),
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

export const layer = layerAt();
