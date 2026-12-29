import { Duration, Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import { News } from "./found.ts";
import { Releases } from "./releases.ts";

const answersWithin = Duration.seconds(30);
const none: typeof News.Type = { en: [], "zh-Hans": [] };

export const newsOf = Effect.fn("releases.newsOf")(
  function* (version: string) {
    const { address } = yield* Releases;
    const response = yield* HttpClient.get(`${address}/download/v${version}/whats-new.json`);

    return response.status === 404
      ? none
      : yield* HttpClientResponse.filterStatusOk(response).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(News)),
          Effect.catchTag("SchemaError", () =>
            Effect.as(Effect.logWarning(`Couldn't read what's new in ${version}`), none),
          ),
        );
  },
  Effect.timeout(answersWithin),
  Effect.provide(FetchHttpClient.layer),
);
