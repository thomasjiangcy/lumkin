import { Context, Data, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "cloudflare";

const Account = Schema.Struct({
  accountId: Schema.String,
  token: Schema.RedactedFromValue(Schema.String),
});
const SavedAccount = Schema.fromJsonString(Account);

export class CloudflareRefused extends Data.TaggedError("CloudflareRefused") {}

export class CloudflareUnavailable extends Data.TaggedError("CloudflareUnavailable") {}

const accountShape = /^[0-9a-f]{32}$/;

const make = Effect.fn("cloudflare.make")(function* (url: string) {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;

  return Cloudflare.of({
    account: secrets.get(secretName).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (value) =>
            Effect.asSome(Schema.decodeEffect(SavedAccount)(Redacted.value(value))),
        }),
      ),
      Effect.catchTag("SchemaError", Effect.die),
    ),
    check: Effect.fn("cloudflare.check")(function* ({ accountId, token }) {
      if (!accountShape.test(accountId)) {
        return yield* new CloudflareRefused();
      }
      const { status } = yield* client
        .execute(
          HttpClientRequest.get(`${url}/accounts/${accountId}/ai/models/search`).pipe(
            HttpClientRequest.setUrlParams({ per_page: "1" }),
            HttpClientRequest.bearerToken(token),
          ),
        )
        .pipe(
          Effect.timeout(Duration.seconds(30)),
          Effect.mapError(() => new CloudflareUnavailable()),
        );

      if (status === 429 || status >= 500) {
        return yield* new CloudflareUnavailable();
      }
      if (status !== 200) {
        return yield* new CloudflareRefused();
      }
    }),
    save: (account) =>
      Effect.flatMap(Schema.encodeEffect(SavedAccount)(account), (value) =>
        secrets.set(secretName, Redacted.make(value)),
      ).pipe(Effect.catchTag("SchemaError", Effect.die)),
    forget: secrets.remove(secretName),
  });
});

export class Cloudflare extends Context.Service<
  Cloudflare,
  {
    readonly account: Effect.Effect<Option.Option<typeof Account.Type>, SecretError>;
    readonly check: (
      account: typeof Account.Type,
    ) => Effect.Effect<void, CloudflareRefused | CloudflareUnavailable>;
    readonly save: (account: typeof Account.Type) => Effect.Effect<void, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/Cloudflare") {
  static readonly layerAt = (url: string) =>
    Layer.effect(Cloudflare, make(url)).pipe(
      Layer.provide([LocalSecrets.shared, FetchHttpClient.layer]),
    );

  static readonly layer = Cloudflare.layerAt("https://api.cloudflare.com/client/v4");
}
