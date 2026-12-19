import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import type { AnthropicConnection } from "@lumkin/api/connections/anthropic-api.ts";
import { defaultAnthropicModel } from "#model/model.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

export const providerName = "Anthropic API";

const secretName = "anthropic";

const anthropicUrl = "https://api.anthropic.com";

const Kept = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    key: Schema.String,
    model: Schema.String,
    contextWindow: Schema.NullOr(Schema.Int),
  }),
);

export interface Connection {
  readonly url: string;
  readonly key: Redacted.Redacted<string>;
  readonly model: string;
  readonly contextWindow: number | undefined;
}

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;

  const connect = (connection: typeof AnthropicConnection.Type) =>
    Schema.encodeEffect(Kept)({
      url: (connection.url ?? anthropicUrl).replace(/\/+$/, ""),
      key: Redacted.value(connection.key),
      model: connection.model ?? defaultAnthropicModel,
      contextWindow: connection.contextWindow ?? null,
    }).pipe(
      Effect.flatMap((value) => secrets.set(secretName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
      Effect.withSpan("anthropicApi.connect"),
    );

  const connection = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) =>
          Effect.map(Schema.decodeEffect(Kept)(Redacted.value(value)), (kept) =>
            Option.some<Connection>({
              url: kept.url,
              key: Redacted.make(kept.key),
              model: kept.model,
              contextWindow: kept.contextWindow ?? undefined,
            }),
          ),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  return AnthropicApi.of({ connect, connection, forget: secrets.remove(secretName) });
});

export class AnthropicApi extends Context.Service<
  AnthropicApi,
  {
    readonly connect: (
      connection: typeof AnthropicConnection.Type,
    ) => Effect.Effect<void, SecretError>;
    readonly connection: Effect.Effect<Option.Option<Connection>, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/AnthropicApi") {
  static readonly layerNoDeps = Layer.effect(AnthropicApi, make);

  static readonly layer = AnthropicApi.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
