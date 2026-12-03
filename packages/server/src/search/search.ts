import { Context, Data, type Effect, type Redacted } from "effect";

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

/** No key works: none is connected, or the provider turned down the one that is. */
export class NoKey extends Data.TaggedError("NoKey") {}

/** Searches the web with whichever provider is connected. */
export class Search extends Context.Service<
  Search,
  {
    readonly connected: Effect.Effect<boolean>;
    readonly search: (
      request: Request,
    ) => Effect.Effect<ReadonlyArray<Found>, SearchFailed | NoKey>;
    /** Whether Parallel takes `key`, found by searching with it. */
    readonly checkParallel: (
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SearchFailed | NoKey>;
  }
>()("lumkin/Search") {}
