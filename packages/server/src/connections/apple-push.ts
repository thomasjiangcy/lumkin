import { createPrivateKey, sign } from "node:crypto";

import { Clock, Context, Data, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { DirectDevice } from "@lumkin/api/notifications.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "apple-push";

const PushKey = Schema.Struct({
  id: Schema.String,
  key: Schema.RedactedFromValue(Schema.String),
});
const SavedKey = Schema.fromJsonString(PushKey);

type To = Pick<typeof DirectDevice.Type, "token" | "app" | "team" | "sandbox">;

export interface Push {
  readonly id: string;
  readonly expiresAt: number;
  readonly payload: Schema.Json;
}

export class PushNotSetUp extends Data.TaggedError("PushNotSetUp") {}

export class PushRefused extends Data.TaggedError("PushRefused")<{ readonly reason: string }> {}

export class KeyRefused extends Data.TaggedError("KeyRefused")<{ readonly reason: string }> {}

export class PushUnavailable extends Data.TaggedError("PushUnavailable")<{
  readonly retryAfter?: Duration.Duration | undefined;
}> {}

export class DeviceGone extends Data.TaggedError("DeviceGone") {}

const Refusal = Schema.Struct({ reason: Schema.String });

const gone = new Set(["BadDeviceToken", "DeviceTokenNotForTopic", "ExpiredToken", "Unregistered"]);
const noDevice = "0".repeat(64);
const tokenLasts = Duration.toMillis("50 minutes");

const environmentOf = ({ team, sandbox }: Pick<To, "team" | "sandbox">) =>
  `${team} ${sandbox ? "sandbox" : "production"}`;

const encoded = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");

const signed = ({ id, key }: typeof PushKey.Type, team: string, now: number) =>
  Effect.try({
    try: () => {
      const claims = `${encoded({ alg: "ES256", kid: id })}.${encoded({ iss: team, iat: Math.floor(now / 1000) })}`;
      const signature = sign("sha256", Buffer.from(claims), {
        key: createPrivateKey(Redacted.value(key)),
        dsaEncoding: "ieee-p1363",
      });

      return `${claims}.${signature.toString("base64url")}`;
    },
    catch: () => new KeyRefused({ reason: "InvalidKey" }),
  });

const make = Effect.fn("applePush.make")(function* (urls: {
  readonly production: string;
  readonly sandbox: string;
}) {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;
  const tokens = new Map<string, { readonly value: string; readonly at: number }>();
  const refusing = new Set<string>();

  const key = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.asSome(Schema.decodeEffect(SavedKey)(Redacted.value(value))),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  const tokenFor = Effect.fnUntraced(function* (key: typeof PushKey.Type, team: string) {
    const now = yield* Clock.currentTimeMillis;
    const known = tokens.get(`${key.id} ${team}`);

    if (known !== undefined && now - known.at < tokenLasts) {
      return known.value;
    }
    const value = yield* signed(key, team, now);

    tokens.set(`${key.id} ${team}`, { value, at: now });

    return value;
  });

  const post = Effect.fn("applePush.post")(function* (
    authorization: string,
    to: To,
    { id, expiresAt, payload }: Push,
  ) {
    const { status, reason } = yield* HttpClientRequest.post(
      `${to.sandbox ? urls.sandbox : urls.production}/3/device/${to.token}`,
    ).pipe(
      HttpClientRequest.bearerToken(authorization),
      HttpClientRequest.setHeaders({
        "apns-topic": to.app,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": String(Math.floor(expiresAt / 1000)),
        "apns-collapse-id": id,
      }),
      HttpClientRequest.bodyJsonUnsafe(payload),
      client.execute,
      Effect.flatMap((response) =>
        response.status === 200
          ? Effect.succeed({ status: 200, reason: "" })
          : HttpClientResponse.schemaBodyJson(Refusal)(response).pipe(
              Effect.orElseSucceed(() => ({ reason: String(response.status) })),
              Effect.map(({ reason }) => ({ status: response.status, reason })),
            ),
      ),
      Effect.timeout(Duration.seconds(10)),
      Effect.mapError(() => new PushUnavailable({})),
    );

    if (status === 200) {
      return;
    }
    if (status === 410 || gone.has(reason)) {
      return yield* new DeviceGone();
    }
    if (reason === "ExpiredProviderToken") {
      tokens.clear();

      return yield* new PushUnavailable({});
    }
    if (status === 429 || status >= 500) {
      return yield* new PushUnavailable({});
    }
    if (status === 403) {
      return yield* new KeyRefused({ reason });
    }

    return yield* new PushRefused({ reason });
  });

  return ApplePush.of({
    key,
    accepted: (to) => Effect.sync(() => !refusing.has(environmentOf(to))),
    send: Effect.fn("applePush.send")(function* (to, push) {
      const saved = yield* Effect.orDie(key);

      if (Option.isNone(saved)) {
        return yield* new PushNotSetUp();
      }
      yield* Effect.flatMap(tokenFor(saved.value, to.team), (token) => post(token, to, push)).pipe(
        Effect.tapErrorTag("KeyRefused", () => Effect.sync(() => refusing.add(environmentOf(to)))),
      );
      refusing.delete(environmentOf(to));
    }),
    check: Effect.fn("applePush.check")(function* (key, to) {
      const now = yield* Clock.currentTimeMillis;

      yield* post(
        yield* signed(key, to.team, now),
        { ...to, token: noDevice },
        { id: "check", expiresAt: now, payload: { aps: {} } },
      ).pipe(Effect.catchTag("DeviceGone", () => Effect.void));
    }),
    save: (key) =>
      Effect.flatMap(Schema.encodeEffect(SavedKey)(key), (value) =>
        secrets.set(secretName, Redacted.make(value)),
      ).pipe(
        Effect.catchTag("SchemaError", Effect.die),
        Effect.andThen(
          Effect.sync(() => {
            tokens.clear();
            refusing.clear();
          }),
        ),
      ),
  });
});

export class ApplePush extends Context.Service<
  ApplePush,
  {
    readonly key: Effect.Effect<Option.Option<typeof PushKey.Type>, SecretError>;
    readonly accepted: (to: Pick<To, "team" | "sandbox">) => Effect.Effect<boolean>;
    readonly save: (key: typeof PushKey.Type) => Effect.Effect<void, SecretError>;
    readonly check: (
      key: typeof PushKey.Type,
      to: To,
    ) => Effect.Effect<void, KeyRefused | PushRefused | PushUnavailable>;
    readonly send: (
      to: To,
      push: Push,
    ) => Effect.Effect<
      void,
      PushNotSetUp | KeyRefused | PushRefused | PushUnavailable | DeviceGone
    >;
  }
>()("lumkin/connections/ApplePush") {
  static readonly layerAt = (urls: { readonly production: string; readonly sandbox: string }) =>
    Layer.effect(ApplePush, make(urls)).pipe(
      Layer.provide([LocalSecrets.shared, FetchHttpClient.layer]),
    );

  static readonly layer = ApplePush.layerAt({
    production: "https://api.push.apple.com",
    sandbox: "https://api.sandbox.push.apple.com",
  });
}
