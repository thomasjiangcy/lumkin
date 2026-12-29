import { Context, Data, type Duration, Effect, Layer, type Scope } from "effect";

import type { Browser } from "./running.ts";

export class CantBrowse extends Data.TaggedError("CantBrowse")<{ readonly why: string }> {}

export type OpenBrowser = Browser & {
  readonly where: string;
  readonly gone: Effect.Effect<void>;
};

export interface BrowserProvider {
  readonly limitedAs?: string;
  readonly staysOpen: Duration.Duration;
  readonly start: (memberId: string) => Effect.Effect<OpenBrowser, CantBrowse, Scope.Scope>;
}

export class BrowserProviders extends Context.Service<
  BrowserProviders,
  { readonly preferred: ReadonlyArray<BrowserProvider>; readonly fallback: BrowserProvider }
>()("lumkin/browser/BrowserProviders") {
  static readonly layerFrom = <E, R, E2 = never, R2 = never>(
    fallback: Effect.Effect<BrowserProvider, E, R>,
    ...preferred: ReadonlyArray<Effect.Effect<BrowserProvider, E2, R2>>
  ) => Layer.effect(BrowserProviders, Effect.all({ preferred: Effect.all(preferred), fallback }));
}
