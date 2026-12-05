import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import type { OpenAiConnection } from "@lumkin/api";
import { defaultModel } from "#model/model.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "openai";

/** OpenAI itself. */
const openAiUrl = "https://api.openai.com/v1";

/** What's kept, as one secret, key and all. */
const Kept = Schema.fromJsonString(
  Schema.Struct({
    url: Schema.String,
    key: Schema.NullOr(Schema.String),
    model: Schema.String,
    contextWindow: Schema.NullOr(Schema.Int),
  }),
);

/** Where to send requests, with what. */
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
      // Paths are added after it, so a trailing slash would double up.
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
    // Only Lumkin writes it, so it can only be unreadable through a bug.
    Effect.catchTag("SchemaError", Effect.die),
  );

  return OpenAiApi.of({ connect, connection, forget: secrets.remove(secretName) });
});

/** OpenAI's API, or anything that answers the same way, connected with an address and a key. */
export class OpenAiApi extends Context.Service<
  OpenAiApi,
  {
    /** Replaces what was connected before. */
    readonly connect: (
      connection: typeof OpenAiConnection.Type,
    ) => Effect.Effect<void, SecretError>;
    readonly connection: Effect.Effect<Option.Option<Connection>, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/OpenAiApi") {
  static readonly layerNoDeps = Layer.effect(OpenAiApi, make);

  /** Kept with the other secrets. */
  static readonly layer = OpenAiApi.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
