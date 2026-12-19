import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Parallel } from "#connections/parallel.ts";
import { freeSearch } from "./free.ts";
import { parallel } from "./parallel.ts";
import { NoKey, type Request, Search, SearchFailed } from "./search.ts";

export const ranOutMessage =
  "Parallel's free searches have run out for now, and the owner has been told. Answer without searching.";

export const layerAt = (
  parallelUrl = "https://api.parallel.ai",
  freeUrl = "https://mcp.parallel.ai/mcp",
) =>
  Layer.effect(
    Search,
    Effect.gen(function* () {
      const connection = yield* Parallel;
      const client = yield* HttpClient.HttpClient;
      const free = yield* freeSearch(freeUrl);

      const searchFree = (request: Request) =>
        Effect.gen(function* () {
          const saved = yield* Effect.orDie(connection.free);

          if (Option.isNone(saved)) {
            return yield* new NoKey();
          }
          const found = yield* free(request).pipe(
            Effect.catchTag("RanOut", () =>
              saved.value.ranOut
                ? Effect.fail<SearchFailed | NoKey>(new SearchFailed({ message: ranOutMessage }))
                : Effect.andThen(
                    Effect.orDie(connection.saveFree({ ranOut: true })),
                    Effect.fail(new NoKey()),
                  ),
            ),
          );

          if (saved.value.ranOut) {
            yield* Effect.orDie(connection.saveFree({ ranOut: false }));
          }
          return found;
        });

      return Search.of({
        connected: Effect.map(
          Effect.orDie(Effect.all([connection.key, connection.free])),
          ([key, free]) => Option.isSome(key) || Option.isSome(free),
        ),
        search: (request) =>
          Effect.flatMap(
            Effect.orDie(connection.key),
            Option.match({
              onNone: () => searchFree(request),
              onSome: (key) => parallel(parallelUrl, key)(request),
            }),
          ).pipe(Effect.provideService(HttpClient.HttpClient, client)),
        ranOut: Effect.map(
          Effect.orDie(connection.free),
          Option.exists(({ ranOut }) => ranOut),
        ),
        allowFree: Effect.orDie(connection.saveFree({ ranOut: false })),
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
