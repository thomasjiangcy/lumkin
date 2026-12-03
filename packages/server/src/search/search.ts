import { Context, Data, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { Parallel } from "#connections/parallel.ts";

/** What to look for: the goal in a sentence, and a few keyword queries for it. */
export interface Request {
  readonly objective: string;
  readonly queries: ReadonlyArray<string>;
}

/** A page that was found, with the parts of it that bear on the search. */
export interface Found {
  readonly url: string;
  readonly title: string | null;
  readonly published: string | null;
  readonly excerpts: ReadonlyArray<string>;
}

export class SearchFailed extends Data.TaggedError("SearchFailed")<{ readonly message: string }> {}

/** Searches the web with whichever provider is connected. */
export class Search extends Context.Service<
  Search,
  {
    readonly connected: Effect.Effect<boolean>;
    readonly search: (request: Request) => Effect.Effect<ReadonlyArray<Found>, SearchFailed>;
  }
>()("lumkin/Search") {}

const ParallelResults = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      title: Schema.optionalKey(Schema.NullOr(Schema.String)),
      publish_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
      excerpts: Schema.Array(Schema.String),
    }),
  ),
});

/** `parallelUrl` is where Parallel's API is, given for tests. */
export const layer = (parallelUrl = "https://api.parallel.ai") =>
  Layer.effect(
    Search,
    Effect.gen(function* () {
      const parallel = yield* Parallel;
      const client = yield* HttpClient.HttpClient;
      // Lumkin's own fault if it can't tell.
      const key = Effect.orDie(parallel.key);

      const onParallel = (key: Redacted.Redacted<string>, { objective, queries }: Request) =>
        Effect.gen(function* () {
          const response = yield* client.execute(
            HttpClientRequest.post(`${parallelUrl}/v1/search`).pipe(
              HttpClientRequest.setHeader("x-api-key", Redacted.value(key)),
              HttpClientRequest.bodyJsonUnsafe({
                objective,
                search_queries: queries,
                mode: "fast",
              }),
            ),
          );

          if (response.status < 200 || response.status >= 300) {
            const body = yield* Effect.orElseSucceed(response.text, () => "");
            return yield* new SearchFailed({
              message: `Parallel answered with status ${response.status}${body === "" ? "." : `: ${body.slice(0, 500)}`}`,
            });
          }

          const { results } = yield* HttpIncomingMessage.schemaBodyJson(ParallelResults)(response);

          return results.map((result): Found => ({
            url: result.url,
            title: result.title ?? null,
            published: result.publish_date ?? null,
            excerpts: result.excerpts,
          }));
        }).pipe(
          Effect.catchTags({
            HttpClientError: (error) =>
              new SearchFailed({ message: `Couldn't reach Parallel: ${error.message}` }),
            SchemaError: (error) =>
              new SearchFailed({
                message: `Parallel answered in a way Lumkin can't read: ${error.message}`,
              }),
          }),
          Effect.withSpan("search.parallel"),
        );

      return Search.of({
        connected: Effect.map(key, Option.isSome),
        search: (request) =>
          Effect.flatMap(
            key,
            Option.match({
              onNone: () =>
                Effect.fail(new SearchFailed({ message: "No search provider is connected yet." })),
              onSome: (key) => onParallel(key, request),
            }),
          ),
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));

/** Searching with Parallel's API itself. */
export const ConnectedSearch = layer();
