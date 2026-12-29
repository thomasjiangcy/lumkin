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

export interface SpareBrowser extends BrowserProvider {
  readonly isConnected: Effect.Effect<boolean>;
}

export class BrowserProviders extends Context.Service<
  BrowserProviders,
  {
    readonly preferred: ReadonlyArray<BrowserProvider>;
    readonly fallback: BrowserProvider;
    readonly whenRefused: SpareBrowser | undefined;
  }
>()("lumkin/browser/BrowserProviders") {
  static readonly layerFrom = <E, R, E2 = never, R2 = never, E3 = never, R3 = never>({
    preferred,
    fallback,
    whenRefused = Effect.undefined,
  }: {
    readonly preferred?: Effect.Effect<BrowserProvider, E2, R2>;
    readonly fallback: Effect.Effect<BrowserProvider, E, R>;
    readonly whenRefused?: Effect.Effect<SpareBrowser | undefined, E3, R3>;
  }) =>
    Layer.effect(
      BrowserProviders,
      Effect.all({
        preferred: Effect.all(preferred === undefined ? [] : [preferred]),
        fallback,
        whenRefused,
      }),
    );
}
