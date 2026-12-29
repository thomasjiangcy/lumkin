import { Context, Data, type Duration, Effect, Layer, type Scope } from "effect";

import type { RunningBrowser } from "./rpcs.ts";

export class CantBrowse extends Data.TaggedError("CantBrowse")<{ readonly why: string }> {}

export interface BrowserProvider {
  readonly name: string;
  readonly about: string;
  readonly limitedAs?: string;
  readonly mostOpen: number;
  readonly staysOpen: Duration.Duration;
  readonly start: (memberId: string) => Effect.Effect<RunningBrowser, CantBrowse, Scope.Scope>;
}

export class BrowserProviders extends Context.Service<
  BrowserProviders,
  readonly [BrowserProvider, ...ReadonlyArray<BrowserProvider>]
>()("lumkin/browser/BrowserProviders") {
  static readonly layerFrom = <E, R>(
    first: Effect.Effect<BrowserProvider, E, R>,
    ...others: ReadonlyArray<Effect.Effect<BrowserProvider, E, R>>
  ) => Layer.effect(BrowserProviders, Effect.all([first, ...others]));
}
