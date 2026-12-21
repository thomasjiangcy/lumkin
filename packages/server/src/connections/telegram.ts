import {
  Clock,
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

export class MessageRefused extends Data.TaggedError("MessageRefused")<{
  readonly chatGone: boolean;
}> {}

export type Button =
  | { readonly text: string; readonly url: string }
  | { readonly text: string; readonly callback_data: string };

export interface Card {
  readonly chat_id: number;
  readonly text: string;
  readonly parse_mode: "HTML";
  readonly reply_markup?: { readonly inline_keyboard: ReadonlyArray<ReadonlyArray<Button>> };
  readonly reply_parameters?: { readonly chat_id: number; readonly message_id: number };
}

export interface Bot {
  readonly token: Redacted.Redacted<string>;
  readonly username: string;
  readonly started: boolean;
  readonly refused: boolean;
  readonly connectedAt: number;
}

const Saved = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.String,
    username: Schema.String,
    started: Schema.Boolean,
    refused: Schema.optionalKey(Schema.Boolean),
    connectedAt: Schema.optionalKey(Schema.Int),
  }),
);

const Reply = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optionalKey(Schema.Unknown),
  error_code: Schema.optionalKey(Schema.Int),
  description: Schema.optionalKey(Schema.String),
  parameters: Schema.optionalKey(Schema.Struct({ retry_after: Schema.optionalKey(Schema.Int) })),
});

const Me = Schema.Struct({ username: Schema.String });

const Sent = Schema.Struct({ message_id: Schema.Int });

const Decoded = Schema.Struct({
  update_id: Schema.Int,
  message: Schema.optionalKey(
    Schema.Struct({
      message_id: Schema.Int,
      chat: Schema.Struct({ id: Schema.Number, type: Schema.String }),
      from: Schema.optionalKey(Schema.Struct({ id: Schema.Number, first_name: Schema.String })),
      text: Schema.optionalKey(Schema.String),
    }),
  ),
  callback_query: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      from: Schema.Struct({ id: Schema.Number }),
      data: Schema.optionalKey(Schema.String),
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
export type Update = typeof Decoded.Type & { readonly raw: unknown };

const UpdateId = Schema.Struct({ update_id: Schema.Int });

const Found = Schema.Struct({ file_path: Schema.String });

const tokenShape = /^\d+:[\w-]+$/;

const unavailable = () => Effect.fail(new TelegramUnavailable({}));

export const make = Effect.fn(function* (url: string) {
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
          HttpClientRequest.post(`${url}/bot${value}/${method}`).pipe(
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
      if (reply.error_code === 403 || reply.error_code === 400) {
        return yield* new MessageRefused({
          chatGone: reply.error_code === 403 || /chat not found/i.test(reply.description ?? ""),
        });
      }
      if (reply.error_code === 409) {
        yield* Effect.logWarning(
          "Another Lumkin is reading this bot's messages, and Telegram lets only one at a time",
        );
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
          Effect.map(Schema.decodeEffect(Saved)(Redacted.value(value)), (saved) =>
            Option.some<Bot>({
              ...saved,
              token: Redacted.make(saved.token),
              refused: saved.refused === true,
              connectedAt: saved.connectedAt ?? 0,
            }),
          ),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  const save = (saved: Bot) =>
    Schema.encodeEffect(Saved)({ ...saved, token: Redacted.value(saved.token) }).pipe(
      Effect.flatMap((value) => secrets.set(secretName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
    );

  return Telegram.of({
    botUsername: Effect.fn("telegram.getMe")(function* (token) {
      const me = yield* call(token, "getMe", {}).pipe(
        Effect.catchTag("MessageRefused", unavailable),
      );

      return yield* Schema.decodeUnknownEffect(Me)(me).pipe(
        Effect.mapError(() => new TelegramUnavailable({})),
        Effect.map(({ username }) => username),
      );
    }),
    connect: Effect.fn("telegram.connect")(function* ({ token, username }) {
      const current = yield* bot;
      const started = Option.exists(
        current,
        (current) => current.username === username && current.started,
      );
      const connectedAt = Option.isSome(current)
        ? current.value.connectedAt
        : yield* Clock.currentTimeMillis;

      yield* save({ token, username, started, refused: false, connectedAt });
      yield* SubscriptionRef.update(version, (n) => n + 1);

      return started;
    }),
    started: Effect.fn("telegram.started")(function* () {
      const current = yield* bot;

      if (Option.isSome(current)) {
        yield* save({ ...current.value, started: true });
      }
    }),
    refused: Effect.fn("telegram.refused")(function* (token) {
      const current = yield* bot;

      if (
        Option.isSome(current) &&
        !current.value.refused &&
        Redacted.value(current.value.token) === Redacted.value(token)
      ) {
        yield* save({ ...current.value, refused: true });
        yield* SubscriptionRef.update(version, (n) => n + 1);
      }
    }),
    forget: secrets
      .remove(secretName)
      .pipe(
        Effect.andThen(SubscriptionRef.update(version, (n) => n + 1)),
        Effect.withSpan("telegram.forget"),
      ),
    bot,
    changes: Stream.map(SubscriptionRef.changes(version), () => undefined),
    skipWaiting: Effect.fn("telegram.deleteWebhook")(function* (token) {
      yield* call(token, "deleteWebhook", { drop_pending_updates: true }).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
      );
    }),
    updates: Effect.fn("telegram.getUpdates")(function* (token, offset) {
      const result = yield* call(token, "getUpdates", {
        timeout: 50,
        allowed_updates: ["message", "my_chat_member", "callback_query"],
        ...(offset === undefined ? {} : { offset }),
      }).pipe(
        Effect.catchTag("MessageRefused", unavailable),
        Effect.timeoutOrElse({
          duration: Duration.seconds(70),
          orElse: () => Effect.fail(new TelegramUnavailable({})),
        }),
      );
      const all: ReadonlyArray<unknown> = Array.isArray(result) ? result : [];

      return all.flatMap((raw) =>
        Option.match(Schema.decodeUnknownOption(UpdateId)(raw), {
          onNone: () => [],
          onSome: ({ update_id }): ReadonlyArray<Update> => [
            Option.match(Schema.decodeUnknownOption(Decoded)(raw), {
              onNone: () => ({ update_id, raw }),
              onSome: (decoded) => ({ ...decoded, raw }),
            }),
          ],
        }),
      );
    }),
    sendMessage: Effect.fn("telegram.sendMessage")(function* (token, chatId, text, html = false) {
      const sent = yield* call(token, "sendMessage", {
        chat_id: chatId,
        text,
        ...(html ? { parse_mode: "HTML" } : {}),
      }).pipe(Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }));

      return yield* Schema.decodeUnknownEffect(Sent)(sent).pipe(
        Effect.mapError(() => new TelegramUnavailable({})),
        Effect.map(({ message_id }) => message_id),
      );
    }),
    sendCard: Effect.fn("telegram.sendCard")(function* (token, card) {
      const sent = yield* call(token, "sendMessage", card).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
      );

      return yield* Schema.decodeUnknownEffect(Sent)(sent).pipe(
        Effect.mapError(() => new TelegramUnavailable({})),
        Effect.map(({ message_id }) => message_id),
      );
    }),
    closeCard: Effect.fn("telegram.editMessageText")(function* (token, chatId, messageId, text) {
      yield* call(token, "editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text,
        parse_mode: "HTML",
      }).pipe(Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }));
    }),
    answerButton: Effect.fn("telegram.answerCallbackQuery")(function* (token, id, text) {
      yield* call(token, "answerCallbackQuery", {
        callback_query_id: id,
        ...(text === undefined ? {} : { text }),
      }).pipe(Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }));
    }),
    typing: Effect.fn("telegram.sendChatAction")(function* (token, chatId) {
      yield* call(token, "sendChatAction", { chat_id: chatId, action: "typing" });
    }),
    leaveChat: Effect.fn("telegram.leaveChat")(function* (token, chatId) {
      yield* call(token, "leaveChat", { chat_id: chatId });
    }),
    file: Effect.fn("telegram.getFile")(function* (token, fileId) {
      const found = yield* call(token, "getFile", { file_id: fileId }).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
        Effect.flatMap(Schema.decodeUnknownEffect(Found)),
        Effect.catchTag("SchemaError", unavailable),
      );
      const response = yield* client
        .get(`${url}/file/bot${Redacted.value(token)}/${found.file_path}`)
        .pipe(
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.filterOrFail(({ status }) => status === 200),
          Effect.mapError(() => new TelegramUnavailable({})),
        );

      return Stream.mapError(response.stream, () => new TelegramUnavailable({}));
    }),
  });
});

export class Telegram extends Context.Service<
  Telegram,
  {
    readonly botUsername: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<string, TokenRefused | TelegramUnavailable>;
    readonly connect: (
      bot: Omit<Bot, "started" | "refused" | "connectedAt">,
    ) => Effect.Effect<boolean, SecretError>;
    readonly started: () => Effect.Effect<void, SecretError>;
    readonly refused: (token: Redacted.Redacted<string>) => Effect.Effect<void, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
    readonly bot: Effect.Effect<Option.Option<Bot>, SecretError>;
    readonly changes: Stream.Stream<void>;
    readonly skipWaiting: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly updates: (
      token: Redacted.Redacted<string>,
      offset: number | undefined,
    ) => Effect.Effect<ReadonlyArray<Update>, TokenRefused | TelegramUnavailable>;
    readonly sendMessage: (
      token: Redacted.Redacted<string>,
      chatId: number,
      text: string,
      html?: boolean,
    ) => Effect.Effect<number, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly sendCard: (
      token: Redacted.Redacted<string>,
      card: Card,
    ) => Effect.Effect<number, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly closeCard: (
      token: Redacted.Redacted<string>,
      chatId: number,
      messageId: number,
      text: string,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly answerButton: (
      token: Redacted.Redacted<string>,
      id: string,
      text?: string,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly typing: (
      token: Redacted.Redacted<string>,
      chatId: number,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly leaveChat: (
      token: Redacted.Redacted<string>,
      chatId: number,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly file: (
      token: Redacted.Redacted<string>,
      fileId: string,
    ) => Effect.Effect<
      Stream.Stream<Uint8Array, TelegramUnavailable>,
      TokenRefused | TelegramUnavailable | MessageRefused
    >;
  }
>()("lumkin/connections/Telegram") {
  static readonly layerAt = (url: string) => Layer.effect(Telegram, make(url));

  static readonly layer = Telegram.layerAt("https://api.telegram.org").pipe(
    Layer.provide([LocalSecrets.layer, FetchHttpClient.layer]),
  );
}
