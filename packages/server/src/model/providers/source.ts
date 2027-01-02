import { Data, type Effect, type Layer } from "effect";
import type { LanguageModel } from "effect/ai";
import { HttpClientError } from "effect/http";

import type { CurrentThread, Effort, Model } from "#model/model.ts";
import type { SecretError } from "#secrets/store.ts";

export type AnswersFrom = Layer.Layer<Model | LanguageModel.LanguageModel, never, CurrentThread>;

export interface Asked {
  readonly name: string;
  readonly effort: Effort | undefined;
  readonly layer: AnswersFrom;
}

export interface Listed {
  readonly name: string;
  readonly label?: string;
  readonly efforts?: ReadonlyArray<Effort>;
}

export class NotListed extends Data.TaggedError("NotListed")<{ readonly cause: unknown }> {
  get refused() {
    return (
      HttpClientError.isHttpClientError(this.cause) &&
      [400, 401, 403].includes(this.cause.response?.status ?? 0)
    );
  }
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
  readonly list: Effect.Effect<ReadonlyArray<Listed>, NotListed, Connection | Needs>;
}
