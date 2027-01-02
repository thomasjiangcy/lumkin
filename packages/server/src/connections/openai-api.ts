import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import type { OpenAiConnection } from "@lumkin/api/connections/openai-api.ts";
import { defaultModel } from "#model/model.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

export const providerName = "OpenAI API";

const secretName = "openai";

export const openAiUrl = "https://api.openai.com/v1";

const Kept = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    key: Schema.NullOr(Schema.String),
    model: Schema.String,
    contextWindow: Schema.NullOr(Schema.Int),
  }),
);

export interface Connection {
  readonly url: string;
  readonly key: Redacted.Redacted<string> | undefined;
  readonly model: string;
  readonly contextWindow: number | undefined;
}

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;

  const connect = (connection: typeof OpenAiConnection.Type) =>
    Schema.encodeEffect(Kept)({
      url: (connection.url ?? openAiUrl).replace(/\/+$/, ""),
      key: connection.key === undefined ? null : Redacted.value(connection.key),
      model: connection.model ?? defaultModel,
      contextWindow: connection.contextWindow ?? null,
    }).pipe(
      Effect.flatMap((value) => secrets.set(secretName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
      Effect.withSpan("openAiApi.connect"),
    );

  const connection = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) =>
          Effect.map(Schema.decodeEffect(Kept)(Redacted.value(value)), (kept) =>
            Option.some<Connection>({
              url: kept.url,
              key: kept.key === null ? undefined : Redacted.make(kept.key),
              model: kept.model,
              contextWindow: kept.contextWindow ?? undefined,
            }),
          ),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  return OpenAiApi.of({ connect, connection, forget: secrets.remove(secretName) });
});

export class OpenAiApi extends Context.Service<
  OpenAiApi,
  {
    readonly connect: (
      connection: typeof OpenAiConnection.Type,
    ) => Effect.Effect<void, SecretError>;
    readonly connection: Effect.Effect<Option.Option<Connection>, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/OpenAiApi") {
  static readonly layerNoDeps = Layer.effect(OpenAiApi, make);

  static readonly layer = OpenAiApi.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
