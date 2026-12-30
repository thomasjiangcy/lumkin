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
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { Poll } from "@lumkin/api/events.ts";
import { Control } from "#control/control.ts";
import { unlinkEveryone } from "#control/linked.ts";
import type { FileError } from "#files/store.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";
import { multipart } from "./multipart.ts";
import { type App, makeApp, type NoApp } from "./app.ts";
import {
  type AppKey,
  type BotRefused,
  type FileGone,
  type KeyRefused,
  Mtproto,
  type Sent as SentMessage,
  type Unreachable,
} from "./mtproto.ts";

const secretName = "telegram";

export class TokenRefused extends Data.TaggedError("TokenRefused") {}

export class TelegramUnavailable extends Data.TaggedError("TelegramUnavailable")<{
  readonly retryAfter?: Duration.Duration;
}> {}

export class TooLargeForBots extends Data.TaggedError("TooLargeForBots") {}

export class MessageRefused extends Data.TaggedError("MessageRefused")<{
  readonly chatGone: boolean;
  readonly fileTooLarge: boolean;
}> {}

export type Button =
  | { readonly text: string; readonly url: string }
  | { readonly text: string; readonly callback_data: string }
  | { readonly text: string; readonly web_app: { readonly url: string } }
  | { readonly text: string; readonly copy_text: { readonly text: string } };

export interface Place {
  readonly message_thread_id?: number;
  readonly reply_parameters?: {
    readonly chat_id?: number;
    readonly message_id: number;
    readonly allow_sending_without_reply?: true;
  };
}

export interface Card extends Place {
  readonly chat_id: number;
  readonly text: string;
  readonly parse_mode?: "HTML";
  readonly reply_markup?: { readonly inline_keyboard: ReadonlyArray<ReadonlyArray<Button>> };
  readonly link_preview_options?: { readonly is_disabled: true };
}

export interface Outgoing {
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly contents: Stream.Stream<Uint8Array, FileError>;
  readonly original: boolean;
}

export const largestSent = 50_000_000;

const largestPhoto = 10_000_000;

const oneToARow = (buttons: ReadonlyArray<Button>): Pick<Card, "reply_markup"> =>
  buttons.length === 0
    ? {}
    : { reply_markup: { inline_keyboard: buttons.map((button) => [button]) } };

const uploadTime = Duration.minutes(10);

const waysToSend: Readonly<Record<string, readonly [method: string, field: string]>> = {
  "image/jpeg": ["sendPhoto", "photo"],
  "image/png": ["sendPhoto", "photo"],
  "image/webp": ["sendPhoto", "photo"],
  "image/gif": ["sendAnimation", "animation"],
  "video/mp4": ["sendVideo", "video"],
  "audio/mpeg": ["sendAudio", "audio"],
  "audio/mp4": ["sendAudio", "audio"],
};

const asDocument = ["sendDocument", "document"] as const;

const wayToSend = ({ mediaType, size, original }: Outgoing) => {
  const way = original ? undefined : waysToSend[mediaType];

  return way === undefined || (way[0] === "sendPhoto" && size > largestPhoto) ? asDocument : way;
};

export interface Bot {
  readonly token: Redacted.Redacted<string>;
  readonly username: string;
  readonly refused: boolean;
  readonly refusedAt?: number;
  readonly groupPrivacy?: boolean;
}

const Saved = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.String,
    username: Schema.String,
    refused: Schema.Boolean,
    refusedAt: Schema.optionalKey(Schema.Int),
    groupPrivacy: Schema.optionalKey(Schema.Boolean),
  }),
);

const Reply = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optionalKey(Schema.Unknown),
  error_code: Schema.optionalKey(Schema.Int),
  description: Schema.optionalKey(Schema.String),
  parameters: Schema.optionalKey(Schema.Struct({ retry_after: Schema.optionalKey(Schema.Int) })),
});

const Me = Schema.Struct({
  username: Schema.String,
  can_read_all_group_messages: Schema.optionalKey(Schema.Boolean),
  has_main_web_app: Schema.optionalKey(Schema.Boolean),
});

const Sent = Schema.Struct({ message_id: Schema.Int });

const PollSent = Schema.Struct({ ...Sent.fields, poll: Schema.Struct({ id: Schema.String }) });

const Membership = Schema.Struct({
  status: Schema.String,
  is_member: Schema.optionalKey(Schema.Boolean),
});

const present = new Set(["creator", "administrator", "member"]);

const Chat = Schema.Struct({
  id: Schema.Number,
  type: Schema.String,
  title: Schema.optionalKey(Schema.String),
});

const Decoded = Schema.Struct({
  update_id: Schema.Int,
  message: Schema.optionalKey(
    Schema.Struct({
      message_id: Schema.Int,
      chat: Chat,
      from: Schema.optionalKey(Schema.Struct({ id: Schema.Number, first_name: Schema.String })),
      text: Schema.optionalKey(Schema.String),
      migrate_from_chat_id: Schema.optionalKey(Schema.Number),
    }),
  ),
  edited_message: Schema.optionalKey(
    Schema.Struct({
      chat: Chat,
      from: Schema.optionalKey(Schema.Struct({ id: Schema.Number })),
    }),
  ),
  callback_query: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      from: Schema.Struct({ id: Schema.Number }),
      data: Schema.optionalKey(Schema.String),
    }),
  ),
  message_reaction: Schema.optionalKey(
    Schema.Struct({
      chat: Chat,
      message_id: Schema.Int,
      user: Schema.optionalKey(Schema.Struct({ id: Schema.Number, first_name: Schema.String })),
      date: Schema.Int,
      new_reaction: Schema.Array(
        Schema.Struct({ type: Schema.String, emoji: Schema.optionalKey(Schema.String) }),
      ),
    }),
  ),
  poll_answer: Schema.optionalKey(
    Schema.Struct({
      poll_id: Schema.String,
      user: Schema.optionalKey(Schema.Struct({ id: Schema.Number, first_name: Schema.String })),
      option_ids: Schema.Array(Schema.Int),
    }),
  ),
  my_chat_member: Schema.optionalKey(
    Schema.Struct({
      chat: Chat,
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
  const control = yield* Control;
  const client = yield* HttpClient.HttpClient;
  const version = yield* SubscriptionRef.make(0);
  const app = yield* makeApp(secrets);

  const uploading = yield* Semaphore.make(1);

  const request = (
    token: Redacted.Redacted<string>,
    method: string,
    withBody: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest,
  ) =>
    Effect.gen(function* () {
      const value = Redacted.value(token);

      if (!tokenShape.test(value)) {
        return yield* new TokenRefused();
      }
      const response = yield* client
        .execute(HttpClientRequest.post(`${url}/bot${value}/${method}`).pipe(withBody))
        .pipe(
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
          Effect.mapError(() => new TelegramUnavailable({})),
        );

      if (response.status === 413) {
        return yield* new MessageRefused({ chatGone: false, fileTooLarge: true });
      }
      const reply = yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Reply)),
        Effect.mapError(() => new TelegramUnavailable({})),
      );

      if (reply.ok) {
        return reply.result;
      }
      if (/message is not modified/i.test(reply.description ?? "")) {
        return null;
      }
      if (reply.error_code === 401 || reply.error_code === 404) {
        return yield* new TokenRefused();
      }
      if (reply.error_code === 403 || reply.error_code === 400) {
        return yield* new MessageRefused({
          chatGone: reply.error_code === 403 || /chat not found/i.test(reply.description ?? ""),
          fileTooLarge: /file is too big/i.test(reply.description ?? ""),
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

  const call = (token: Redacted.Redacted<string>, method: string, body: object) =>
    request(token, method, HttpClientRequest.bodyJsonUnsafe(body));

  const messageId = (sent: unknown) =>
    Schema.decodeUnknownEffect(Sent)(sent).pipe(
      Effect.mapError(() => new TelegramUnavailable({})),
      Effect.map(({ message_id }) => message_id),
    );

  const bot = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) =>
          Effect.map(Schema.decodeEffect(Saved)(Redacted.value(value)), (saved) =>
            Option.some<Bot>({ ...saved, token: Redacted.make(saved.token) }),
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

  const unpairEveryone = unlinkEveryone("telegram").pipe(
    Effect.orDie,
    Effect.provideService(Control, control),
  );

  return Telegram.of({
    aboutBot: Effect.fn("telegram.getMe")(function* (token) {
      const me = yield* call(token, "getMe", {}).pipe(
        Effect.catchTag("MessageRefused", unavailable),
      );

      return yield* Schema.decodeUnknownEffect(Me)(me).pipe(
        Effect.mapError(() => new TelegramUnavailable({})),
        Effect.map(
          ({
            username,
            can_read_all_group_messages: readsAll = false,
            has_main_web_app: miniApp = false,
          }) => ({ username, groupPrivacy: !readsAll, miniApp }),
        ),
      );
    }),
    turnOffGroupPrivacy: Effect.fn("telegram.setMySettings")(function* (token) {
      yield* call(token, "setMySettings", { can_read_all_group_messages: true });
    }),
    connect: Effect.fn("telegram.connect")(function* ({ token, username, groupPrivacy = false }) {
      const current = yield* bot;

      if (!Option.exists(current, (current) => current.username === username)) {
        yield* unpairEveryone;
      }
      yield* save({ token, username, refused: false, groupPrivacy });
      yield* SubscriptionRef.update(version, (n) => n + 1);
    }),
    refused: Effect.fn("telegram.refused")(function* (token) {
      const current = yield* bot;

      if (
        Option.isSome(current) &&
        !current.value.refused &&
        Redacted.value(current.value.token) === Redacted.value(token)
      ) {
        yield* Effect.logWarning(
          "Telegram turned down the bot's token, so Lumkin stopped using it",
        );
        yield* save({
          ...current.value,
          refused: true,
          refusedAt: yield* Clock.currentTimeMillis,
        });
        yield* SubscriptionRef.update(version, (n) => n + 1);
      }
    }),
    forget: secrets
      .remove(secretName)
      .pipe(
        Effect.andThen(app.forget),
        Effect.andThen(unpairEveryone),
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
        allowed_updates: [
          "message",
          "edited_message",
          "message_reaction",
          "poll_answer",
          "my_chat_member",
          "callback_query",
        ],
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
    sendMessage: Effect.fn("telegram.sendMessage")(function* (
      token,
      chatId,
      text,
      { html = false, previews = true, silent = false, place = {}, buttons = [] } = {},
    ) {
      const sent = yield* call(token, "sendMessage", {
        chat_id: chatId,
        text,
        ...place,
        ...(html ? { parse_mode: "HTML" } : {}),
        ...(previews ? {} : { link_preview_options: { is_disabled: true } }),
        ...oneToARow(buttons),
        ...(silent ? { disable_notification: true } : {}),
      }).pipe(Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }));

      return yield* messageId(sent);
    }),
    sendRichMessage: Effect.fn("telegram.sendRichMessage")(function* (
      token,
      chatId,
      html,
      { silent = false, place = {}, buttons = [] } = {},
    ) {
      const sent = yield* call(token, "sendRichMessage", {
        chat_id: chatId,
        rich_message: { html },
        ...place,
        ...oneToARow(buttons),
        ...(silent ? { disable_notification: true } : {}),
      }).pipe(Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }));

      return yield* messageId(sent);
    }),
    sendFile: Effect.fn("telegram.sendFile")(function* (token, chatId, file, topic) {
      const send = ([method, field]: readonly [string, string]) => {
        const { contentType, body } = multipart(
          {
            chat_id: String(chatId),
            ...(topic === undefined ? {} : { message_thread_id: String(topic) }),
          },
          { ...file, field },
        );

        return request(token, method, HttpClientRequest.bodyStream(body, { contentType })).pipe(
          Effect.timeoutOrElse({ duration: uploadTime, orElse: unavailable }),
          (upload) => uploading.withPermit(upload),
        );
      };
      const way = wayToSend(file);
      const sent = yield* send(way).pipe(
        Effect.catchTag("MessageRefused", (refused) =>
          refused.chatGone || way === asDocument ? Effect.fail(refused) : send(asDocument),
        ),
      );

      return yield* messageId(sent);
    }),
    sendCard: Effect.fn("telegram.sendCard")(function* (token, card) {
      const sent = yield* call(token, "sendMessage", card).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
      );

      return yield* messageId(sent);
    }),
    editCard: Effect.fn("telegram.editMessageText")(function* (token, messageId, card) {
      yield* call(token, "editMessageText", { ...card, message_id: messageId }).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
      );
    }),
    answerButton: Effect.fn("telegram.answerCallbackQuery")(function* (token, id, text) {
      yield* call(token, "answerCallbackQuery", {
        callback_query_id: id,
        ...(text === undefined ? {} : { text }),
      }).pipe(Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }));
    }),
    react: Effect.fn("telegram.setMessageReaction")(function* (token, chatId, messageId, emoji) {
      yield* call(token, "setMessageReaction", {
        chat_id: chatId,
        message_id: messageId,
        reaction: [{ type: "emoji", emoji }],
      });
    }),
    sendPoll: Effect.fn("telegram.sendPoll")(function* (token, chatId, poll, place) {
      const { question, options, several } = poll;
      const { message_id: messageId, poll: sent } = yield* call(token, "sendPoll", {
        chat_id: chatId,
        question,
        options: options.map((text) => ({ text })),
        is_anonymous: false,
        allows_multiple_answers: several,
        ...place,
      }).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
        Effect.flatMap(Schema.decodeUnknownEffect(PollSent)),
        Effect.catchTag("SchemaError", unavailable),
      );

      return { messageId, pollId: sent.id };
    }),
    typing: Effect.fn("telegram.sendChatAction")(function* (token, chatId) {
      yield* call(token, "sendChatAction", { chat_id: chatId, action: "typing" });
    }),
    leaveChat: Effect.fn("telegram.leaveChat")(function* (token, chatId) {
      yield* call(token, "leaveChat", { chat_id: chatId });
    }),
    isInGroup: Effect.fn("telegram.getChatMember")(function* (token, chatId, userId) {
      const { status, is_member } = yield* call(token, "getChatMember", {
        chat_id: chatId,
        user_id: userId,
      }).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Membership)),
        Effect.catchTag("SchemaError", unavailable),
        Effect.catchTag("MessageRefused", () =>
          Effect.succeed({ status: "left", is_member: false }),
        ),
      );

      return present.has(status) || (status === "restricted" && is_member === true);
    }),
    file: Effect.fn("telegram.getFile")(function* (token, fileId) {
      const found = yield* call(token, "getFile", { file_id: fileId }).pipe(
        Effect.timeoutOrElse({ duration: Duration.seconds(30), orElse: unavailable }),
        Effect.flatMap(Schema.decodeUnknownEffect(Found)),
        Effect.catchTag("SchemaError", unavailable),
        Effect.catchTag("MessageRefused", (refused) =>
          Effect.fail(refused.fileTooLarge ? new TooLargeForBots() : refused),
        ),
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
    app: app.saved,
    signInApp: app.signIn,
    saveApp: app.save,
    largeFile: app.file,
  });
});

export class Telegram extends Context.Service<
  Telegram,
  {
    readonly aboutBot: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<
      { readonly username: string; readonly groupPrivacy: boolean; readonly miniApp: boolean },
      TokenRefused | TelegramUnavailable
    >;
    readonly turnOffGroupPrivacy: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly connect: (bot: Omit<Bot, "refused" | "refusedAt">) => Effect.Effect<void, SecretError>;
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
      options?: {
        readonly html?: boolean;
        readonly previews?: boolean;
        readonly silent?: boolean;
        readonly place?: Place;
        readonly buttons?: ReadonlyArray<Button>;
      },
    ) => Effect.Effect<number, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly sendRichMessage: (
      token: Redacted.Redacted<string>,
      chatId: number,
      html: string,
      options?: {
        readonly silent?: boolean;
        readonly place?: Place;
        readonly buttons?: ReadonlyArray<Button>;
      },
    ) => Effect.Effect<number, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly sendFile: (
      token: Redacted.Redacted<string>,
      chatId: number,
      file: Outgoing,
      topic?: number,
    ) => Effect.Effect<number, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly sendCard: (
      token: Redacted.Redacted<string>,
      card: Card,
    ) => Effect.Effect<number, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly editCard: (
      token: Redacted.Redacted<string>,
      messageId: number,
      card: Card,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly answerButton: (
      token: Redacted.Redacted<string>,
      id: string,
      text?: string,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly react: (
      token: Redacted.Redacted<string>,
      chatId: number,
      messageId: number,
      emoji: string,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly sendPoll: (
      token: Redacted.Redacted<string>,
      chatId: number,
      poll: typeof Poll.Type,
      place: Place,
    ) => Effect.Effect<
      { readonly messageId: number; readonly pollId: string },
      TokenRefused | TelegramUnavailable | MessageRefused
    >;
    readonly typing: (
      token: Redacted.Redacted<string>,
      chatId: number,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly leaveChat: (
      token: Redacted.Redacted<string>,
      chatId: number,
    ) => Effect.Effect<void, TokenRefused | TelegramUnavailable | MessageRefused>;
    readonly isInGroup: (
      token: Redacted.Redacted<string>,
      chatId: number,
      userId: number,
    ) => Effect.Effect<boolean, TokenRefused | TelegramUnavailable>;
    readonly file: (
      token: Redacted.Redacted<string>,
      fileId: string,
    ) => Effect.Effect<
      Stream.Stream<Uint8Array, TelegramUnavailable>,
      TokenRefused | TelegramUnavailable | MessageRefused | TooLargeForBots
    >;
    readonly app: Effect.Effect<Option.Option<App>, SecretError>;
    readonly signInApp: (
      key: AppKey,
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<App, KeyRefused | BotRefused | Unreachable>;
    readonly saveApp: (app: App) => Effect.Effect<void, SecretError>;
    readonly largeFile: (
      token: Redacted.Redacted<string>,
      sent: SentMessage,
    ) => Stream.Stream<Uint8Array, NoApp | BotRefused | FileGone | Unreachable | SecretError>;
  }
>()("lumkin/connections/Telegram") {
  static readonly layerAt = (url: string, mtproto = Mtproto.layer) =>
    Layer.effect(Telegram, make(url)).pipe(
      Layer.provide([LocalSecrets.shared, FetchHttpClient.layer, mtproto]),
    );

  static readonly layer = Telegram.layerAt("https://api.telegram.org");
}
