import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import type { KeyProvider } from "@lumkin/api/providers.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

type Provider = typeof KeyProvider.Type;

const Kept = Schema.fromJsonString(
  Schema.Struct({ key: Schema.String, url: Schema.NullOr(Schema.String) }),
);

export interface KeptKey {
  readonly key: Redacted.Redacted<string>;
  readonly url?: string;
}

const secretName = (provider: Provider) => `model-key-${provider}`;

const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;

  return ModelKeys.of({
    connect: (provider, { key, url }) =>
      Schema.encodeEffect(Kept)({
        key: Redacted.value(key),
        url: url?.replace(/\/+$/, "") ?? null,
      }).pipe(
        Effect.flatMap((value) => secrets.set(secretName(provider), Redacted.make(value))),
        Effect.catchTag("SchemaError", Effect.die),
        Effect.withSpan("modelKeys.connect", { attributes: { provider } }),
      ),
    keyFor: (provider) =>
      secrets.get(secretName(provider)).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeedNone,
            onSome: (value) =>
              Effect.map(Schema.decodeEffect(Kept)(Redacted.value(value)), ({ key, url }) =>
                Option.some<KeptKey>({ key: Redacted.make(key), ...(url === null ? {} : { url }) }),
              ),
          }),
        ),
        Effect.catchTag("SchemaError", Effect.die),
      ),
    forget: (provider) => secrets.remove(secretName(provider)),
  });
});

export class ModelKeys extends Context.Service<
  ModelKeys,
  {
    readonly connect: (provider: Provider, key: KeptKey) => Effect.Effect<void, SecretError>;
    readonly keyFor: (provider: Provider) => Effect.Effect<Option.Option<KeptKey>, SecretError>;
    readonly forget: (provider: Provider) => Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/ModelKeys") {
  static readonly layerNoDeps = Layer.effect(ModelKeys, make);

  static readonly layer = ModelKeys.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
