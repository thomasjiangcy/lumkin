import { Effect, Layer, Option } from "effect";
import { HttpClient } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Parallel } from "#connections/parallel.ts";
import { parallel } from "./parallel.ts";
import { NoKey, Search } from "./search.ts";

export const layerAt = (parallelUrl = "https://api.parallel.ai") =>
  Layer.effect(
    Search,
    Effect.gen(function* () {
      const { key } = yield* Parallel;
      const client = yield* HttpClient.HttpClient;
      const connected = Effect.orDie(key);

      return Search.of({
        connected: Effect.map(connected, Option.isSome),
        search: (request) =>
          Effect.flatMap(
            connected,
            Option.match({
              onNone: () => Effect.fail(new NoKey()),
              onSome: (key) => parallel(parallelUrl, key)(request),
            }),
          ).pipe(Effect.provideService(HttpClient.HttpClient, client)),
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
