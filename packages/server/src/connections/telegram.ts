import { Context, Data, Effect, Layer, type Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "telegram";

export class TokenRefused extends Data.TaggedError("TokenRefused") {}

export class TelegramUnavailable extends Data.TaggedError("TelegramUnavailable") {}

const Me = Schema.Struct({
  ok: Schema.Literal(true),
  result: Schema.Struct({ username: Schema.String }),
});

const tokenShape = /^\d+:[\w-]+$/;

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;

  const botUsername = Effect.fn("telegram.check")(function* (token: Redacted.Redacted<string>) {
    const value = Redacted.value(token);

    if (!tokenShape.test(value)) {
      return yield* new TokenRefused();
    }
    const response = yield* client.get(`https://api.telegram.org/bot${value}/getMe`).pipe(
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.mapError(() => new TelegramUnavailable()),
    );

    if (response.status === 401 || response.status === 404) {
      return yield* new TokenRefused();
    }
    const me = yield* HttpClientResponse.schemaBodyJson(Me)(response).pipe(
      Effect.mapError(() => new TelegramUnavailable()),
    );

    return me.result.username;
  });

  return Telegram.of({
    botUsername,
    connect: (token) => secrets.set(secretName, token).pipe(Effect.withSpan("telegram.connect")),
    token: secrets.get(secretName),
  });
});
export class Telegram extends Context.Service<
  Telegram,
  {
    readonly botUsername: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<string, TokenRefused | TelegramUnavailable>;
    readonly connect: (token: Redacted.Redacted<string>) => Effect.Effect<void, SecretError>;
    readonly token: Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
  }
>()("lumkin/connections/Telegram") {
  static readonly layerNoDeps = Layer.effect(Telegram, make);
  static readonly layer = Telegram.layerNoDeps.pipe(
    Layer.provide([LocalSecrets.layer, FetchHttpClient.layer]),
  );
}
