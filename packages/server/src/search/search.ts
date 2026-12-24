import { Context, Data, type Effect, type Redacted } from "effect";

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

export class KeyRefused extends Data.TaggedError("KeyRefused") {}

export class Search extends Context.Service<
  Search,
  {
    readonly connected: Effect.Effect<boolean>;
    readonly search: (
      request: Request,
    ) => Effect.Effect<ReadonlyArray<Found>, SearchFailed | RanOut>;
    readonly checkParallel: (
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SearchFailed | KeyRefused>;
  }
>()("lumkin/Search") {}
