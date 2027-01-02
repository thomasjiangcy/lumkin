import type { Effect, Layer } from "effect";
import type { LanguageModel } from "effect/ai";

import type { CurrentThread, Effort, Model } from "#model/model.ts";
import type { SecretError } from "#secrets/store.ts";

export type AnswersFrom = Layer.Layer<Model | LanguageModel.LanguageModel, never, CurrentThread>;

export interface Asked {
  readonly name: string;
  readonly effort: Effort | undefined;
  readonly layer: AnswersFrom;
}

export interface ModelSource<Connection, Needs = never> {
  readonly name: string;
  readonly smallModel?: string;
  readonly strongestModel?: string;
  readonly isConnected: Effect.Effect<boolean, SecretError, Connection>;
  readonly forget: Effect.Effect<void, SecretError, Connection>;
  readonly ask: (
    name: string,
    effort: Effort | undefined,
  ) => Effect.Effect<Asked, SecretError, Connection | Needs>;
  readonly effortsOf?: (
    model: string,
  ) => Effect.Effect<ReadonlyArray<string> | undefined, string, Connection | Needs>;
}
