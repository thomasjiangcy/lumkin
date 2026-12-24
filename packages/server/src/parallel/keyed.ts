import { Data, Effect, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { type Found, type Request, SearchFailed } from "#search/search.ts";

export class KeyRefused extends Data.TaggedError("KeyRefused") {}

export const Results = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      title: Schema.optionalKey(Schema.NullOr(Schema.String)),
      publish_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
      excerpts: Schema.Array(Schema.String),
    }),
  ),
});

export const foundFrom = (result: (typeof Results.Type)["results"][number]): Found => ({
  url: result.url,
  title: result.title ?? null,
  published: result.publish_date ?? null,
  excerpts: result.excerpts,
});

export const keyedSearch =
  (url: string, key: Redacted.Redacted<string>) =>
  ({ objective, queries }: Request) =>
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.execute(
        HttpClientRequest.post(`${url}/v1/search`).pipe(
          HttpClientRequest.setHeader("x-api-key", Redacted.value(key)),
          HttpClientRequest.bodyJsonUnsafe({ objective, search_queries: queries, mode: "fast" }),
        ),
      );

      if (response.status === 401 || response.status === 403) {
        return yield* new KeyRefused();
      }
      if (response.status < 200 || response.status >= 300) {
        const body = yield* Effect.orElseSucceed(response.text, () => "");
        return yield* new SearchFailed({
          message: `Parallel answered with status ${response.status}${body === "" ? "." : `: ${body.slice(0, 500)}`}`,
        });
      }

      const { results } = yield* HttpIncomingMessage.schemaBodyJson(Results)(response);

      return results.map(foundFrom);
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
