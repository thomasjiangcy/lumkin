import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { SqlClient } from "effect/sql";

import { Parallel } from "#connections/parallel.ts";
import { readSettings } from "#settings.ts";
import { freeSearch } from "./free.ts";
import { parallel } from "./parallel.ts";
import { RanOut, type Request, Search, SearchFailed } from "./search.ts";

export const ranOutMessage =
  "The free web searches have run out for now, and the owner has been told. Answer without searching.";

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

      const searchFree = (request: Request) =>
        Effect.gen(function* () {
          const ranOutBefore = yield* Effect.orDie(connection.ranOut);
          const found = yield* free(request).pipe(
            Effect.catchTag("RanOut", () =>
              ranOutBefore
                ? Effect.fail<SearchFailed | RanOut>(new SearchFailed({ message: ranOutMessage }))
                : Effect.andThen(
                    Effect.orDie(connection.saveRanOut(true)),
                    Effect.fail(new RanOut()),
                  ),
            ),
          );

          if (ranOutBefore) {
            yield* Effect.orDie(connection.saveRanOut(false));
          }
          return found;
        });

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
              ? searchFree(request)
              : parallel(
                  parallelUrl,
                  key.value,
                )(request).pipe(
                  Effect.catchTag("KeyRefused", () =>
                    Effect.andThen(
                      Effect.logWarning("Parallel refused the key, so this search was a free one."),
                      searchFree(request),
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
