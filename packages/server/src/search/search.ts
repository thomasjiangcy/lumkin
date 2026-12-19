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

export class NoKey extends Data.TaggedError("NoKey") {}

export class Search extends Context.Service<
  Search,
  {
    readonly connected: Effect.Effect<boolean>;
    readonly search: (
      request: Request,
    ) => Effect.Effect<ReadonlyArray<Found>, SearchFailed | NoKey>;
    readonly ranOut: Effect.Effect<boolean>;
    readonly allowFree: Effect.Effect<void>;
    readonly checkParallel: (
      key: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SearchFailed | NoKey>;
  }
>()("lumkin/Search") {}
