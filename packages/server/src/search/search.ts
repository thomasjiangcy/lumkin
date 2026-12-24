import { Context, Data, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { readSettings } from "#settings.ts";

export interface Request {
  readonly objective: string;
  readonly queries: ReadonlyArray<string>;
}

export interface Found {
  readonly url: string;
  readonly title: string | null;
  readonly published: string | null;
  readonly excerpts: ReadonlyArray<string>;
}

export class SearchFailed extends Data.TaggedError("SearchFailed")<{ readonly message: string }> {}

export class RanOut extends Data.TaggedError("RanOut") {}

type SearchTheWeb = (
  request: Request,
) => Effect.Effect<ReadonlyArray<Found>, SearchFailed | RanOut>;

export class SearchProvider extends Context.Service<
  SearchProvider,
  {
    readonly name: string;
    readonly search: SearchTheWeb;
    readonly hasKey: Effect.Effect<boolean>;
    readonly forget: Effect.Effect<void>;
  }
>()("lumkin/SearchProvider") {}

export const turnedOffMessage =
  "The owner turned web search off. Answer without it. They can turn it back on by asking you to.";

export class Search extends Context.Service<Search, { readonly search: SearchTheWeb }>()(
  "lumkin/Search",
) {
  static readonly layer = Layer.effect(
    Search,
    Effect.gen(function* () {
      const provider = yield* SearchProvider;
      const sql = yield* SqlClient.SqlClient;

      return {
        search: Effect.fnUntraced(function* (request) {
          const { "search.enabled": enabled } = yield* readSettings().pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orDie,
          );

          return yield* enabled
            ? provider.search(request)
            : new SearchFailed({ message: turnedOffMessage });
        }),
      };
    }),
  );
}
