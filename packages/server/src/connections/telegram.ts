import {
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
  SubscriptionRef,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "telegram";

export class TokenRefused extends Data.TaggedError("TokenRefused") {}

export class TelegramUnavailable extends Data.TaggedError("TelegramUnavailable")<{
  readonly retryAfter?: Duration.Duration;
}> {}

export interface Bot {
  readonly token: Redacted.Redacted<string>;
  readonly username: string;
}

const Saved = Schema.fromJsonString(
  Schema.Struct({ token: Schema.String, username: Schema.String }),
);

const Reply = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optionalKey(Schema.Unknown),
  error_code: Schema.optionalKey(Schema.Int),
  parameters: Schema.optionalKey(Schema.Struct({ retry_after: Schema.optionalKey(Schema.Int) })),
});

const Me = Schema.Struct({ username: Schema.String });

export const Update = Schema.Struct({
  update_id: Schema.Int,
  message: Schema.optionalKey(
    Schema.Struct({
      chat: Schema.Struct({ id: Schema.Number, type: Schema.String }),
      from: Schema.optionalKey(Schema.Struct({ id: Schema.Number, first_name: Schema.String })),
      text: Schema.optionalKey(Schema.String),
    }),
  ),
  my_chat_member: Schema.optionalKey(
    Schema.Struct({
      chat: Schema.Struct({ id: Schema.Number, type: Schema.String }),
      from: Schema.Struct({ id: Schema.Number }),
      old_chat_member: Schema.Struct({ status: Schema.String }),
      new_chat_member: Schema.Struct({ status: Schema.String }),
    }),
  ),
});
export type Update = typeof Update.Type;

const UpdateId = Schema.Struct({ update_id: Schema.Int });

const tokenShape = /^\d+:[\w-]+$/;

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  const client = yield* HttpClient.HttpClient;
  const version = yield* SubscriptionRef.make(0);

  const call = (token: Redacted.Redacted<string>, method: string, body: object) =>
    Effect.gen(function* () {
      const value = Redacted.value(token);

      if (!tokenShape.test(value)) {
        return yield* new TokenRefused();
      }
      const response = yield* client
        .execute(
          HttpClientRequest.post(`https://api.telegram.org/bot${value}/${method}`).pipe(
            HttpClientRequest.bodyJsonUnsafe(body),
          ),
        )
        .pipe(
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.mapError(() => new TelegramUnavailable({})),
        );
      const reply = yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Reply)),
        Effect.mapError(() => new TelegramUnavailable({})),
      );

      if (reply.ok) {
        return reply.result;
      }
      if (reply.error_code === 401 || reply.error_code === 404) {
        return yield* new TokenRefused();
      }
      const retryAfter = reply.parameters?.retry_after;

      return yield* new TelegramUnavailable(
        retryAfter === undefined ? {} : { retryAfter: Duration.seconds(retryAfter) },
      );
    });

  const bot = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) =>
          Effect.map(Schema.decodeEffect(Saved)(Redacted.value(value)), ({ token, username }) =>
            Option.some<Bot>({ token: Redacted.make(token), username }),
          ),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  return Telegram.of({
    botUsername: Effect.fn("telegram.getMe")(function* (token) {
      const me = yield* call(token, "getMe", {});

      return yield* Schema.decodeUnknownEffect(Me)(me).pipe(
        Effect.mapError(() => new TelegramUnavailable({})),
        Effect.map(({ username }) => username),
      );
    }),
    connect: ({ token, username }) =>
      Schema.encodeEffect(Saved)({ token: Redacted.value(token), username }).pipe(
        Effect.flatMap((value) => secrets.set(secretName, Redacted.make(value))),
        Effect.catchTag("SchemaError", Effect.die),
        Effect.andThen(SubscriptionRef.update(version, (n) => n + 1)),
        Effect.withSpan("telegram.connect"),
      ),
    bot,
    changes: Stream.map(SubscriptionRef.changes(version), () => undefined),
    updates: Effect.fn("telegram.getUpdates")(function* (token, offset) {
      const result = yield* call(token, "getUpdates", {
        timeout: 50,
        allowed_updates: ["message", "my_chat_member"],
        ...(offset === undefined ? {} : { offset }),
      }).pipe(
        Effect.timeoutOrElse({
          duration: Duration.seconds(70),
          orElse: () => Effect.fail(new TelegramUnavailable({})),
        }),
      );
      const all: ReadonlyArray<unknown> = Array.isArray(result) ? result : [];

      return all.flatMap((raw) =>
        Option.match(Schema.decodeUnknownOption(UpdateId)(raw), {
          onNone: () => [],
          onSome: ({ update_id }) => [
            Option.getOrElse(Schema.decodeUnknownOption(Update)(raw), (): Update => ({
              update_id,
            })),
          ],
        }),
      );
    }),
    sendMessage: Effect.fn("telegram.sendMessage")(function* (token, chatId, text) {
      yield* call(token, "sendMessage", { chat_id: chatId, text });
    }),
    leaveChat: Effect.fn("telegram.leaveChat")(function* (token, chatId) {
      yield* call(token, "leaveChat", { chat_id: chatId });
    }),
  });
});

export class Telegram extends Context.Service<
  Telegram,
  {
    readonly botUsername: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<string, TokenRefused | TelegramUnavailable>;
    readonly connect: (bot: Bot) => Effect.Effect<void, SecretError>;
    readonly bot: Effect.Effect<Option.Option<Bot>, SecretError>;
    readonly changes: Stream.Stream<void>;
    readonly updates: (
      token: Redacted.Redacted<string>,
      offset: number | undefined,
    ) => Effect.Effect<ReadonlyArray<Update>, TokenRefused | TelegramUnavailable>;
    readonly sendMessage: (
      token: Redacted.Redacted<string>,
      chatId: number,
      text: string,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable>;
    readonly leaveChat: (
      token: Redacted.Redacted<string>,
      chatId: number,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable>;
  }
>()("lumkin/connections/Telegram") {
  static readonly layerNoDeps = Layer.effect(Telegram, make);

  static readonly layer = Telegram.layerNoDeps.pipe(
    Layer.provide([LocalSecrets.layer, FetchHttpClient.layer]),
  );
}
