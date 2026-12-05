import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import type { AnthropicConnection } from "@lumkin/api";
import { defaultAnthropicModel } from "#model/model.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "anthropic";

/** Anthropic itself. Requests add `/v1/messages` to it. */
const anthropicUrl = "https://api.anthropic.com";

/** What's kept, as one secret, key and all. */
const Kept = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    key: Schema.String,
    model: Schema.String,
    contextWindow: Schema.NullOr(Schema.Int),
  }),
);

/** Where to send requests, with what. */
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
      // Paths are added after it, so a trailing slash would double up.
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
    // Only Lumkin writes it, so it can only be unreadable through a bug.
    Effect.catchTag("SchemaError", Effect.die),
  );

  return AnthropicApi.of({ connect, connection, forget: secrets.remove(secretName) });
});

/** Anthropic's API, connected with a key. */
export class AnthropicApi extends Context.Service<
  AnthropicApi,
  {
    /** Replaces what was connected before. */
    readonly connect: (
      connection: typeof AnthropicConnection.Type,
    ) => Effect.Effect<void, SecretError>;
    readonly connection: Effect.Effect<Option.Option<Connection>, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/AnthropicApi") {
  static readonly layerNoDeps = Layer.effect(AnthropicApi, make);

  /** Kept with the other secrets. */
  static readonly layer = AnthropicApi.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
