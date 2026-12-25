import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { TelegramMark } from "#components/logos.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { AskHead, Connected, declineAsk } from "./ask.ts";
import { AppKey, appKeyFrom, AppKeySteps, keyRefusedWords } from "./telegram-app-key.ts";
import { words } from "#words.ts";

const Failure = Schema.Literals(["key-refused", "bot-refused", "unavailable", "failed"]);

export const TelegramLargeFilesAskMessage = UiSchema.TaggedEnum({
  UpdatedAppId: { text: Schema.String },
  UpdatedAppHash: { text: Schema.String },
  RequestedConnect: {},
  SucceededAllowLargeFiles: {},
  FailedAllowLargeFiles: { failure: Failure },
  RequestedDecline: {},
  SucceededDeclineLargeFiles: {},
  FailedDeclineLargeFiles: {},
});

export class AllowLargeFiles extends Command.Service<AllowLargeFiles>()("thread/AllowLargeFiles", {
  args: { app: AppKey },
  success: TelegramLargeFilesAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const failed = (failure: typeof Failure.Type) =>
        Effect.succeed(TelegramLargeFilesAskMessage.FailedAllowLargeFiles({ failure }));

      return ({ app: { id, hash } }) =>
        lumkin.telegram.allowLargeFiles({ payload: { id, hash: Redacted.make(hash) } }).pipe(
          Effect.map(() => TelegramLargeFilesAskMessage.SucceededAllowLargeFiles()),
          Effect.catchTags({
            UnprocessableEntity: () => failed("key-refused"),
            BadRequest: () => failed("bot-refused"),
            ServiceUnavailable: () => failed("unavailable"),
          }),
          Effect.catch(() => failed("failed")),
        );
    }),
  );
}

export class DeclineLargeFiles extends Command.Service<DeclineLargeFiles>()(
  "thread/DeclineLargeFiles",
  {
    args: { thread: ThreadId, toolCallId: Schema.String },
    success: TelegramLargeFilesAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => TelegramLargeFilesAskMessage.SucceededDeclineLargeFiles(),
              onFailure: () => TelegramLargeFilesAskMessage.FailedDeclineLargeFiles(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  "key-refused": keyRefusedWords,
  "bot-refused": "Telegram stopped accepting your bot's token. Connect the bot again first.",
  unavailable: "Telegram didn't answer. Try again in a moment.",
  failed: words.cardsFailed,
};

export const TelegramLargeFilesAskNoDeps = Html.component({
  name: "TelegramLargeFilesAsk",
  props: Schema.Struct({ id: Schema.String, thread: ThreadId, toolCallId: Schema.String }),
  model: Schema.Struct({
    appId: Schema.String,
    appHash: Schema.String,
    connecting: Schema.Boolean,
    connected: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: TelegramLargeFilesAskMessage,
}).make({
  init: () => ({
    appId: "",
    appHash: "",
    connecting: false,
    connected: false,
    declining: false,
    failure: null,
  }),
  update: {
    UpdatedAppId: ($, { text }) => $.evolve({ appId: text, failure: null }),
    UpdatedAppHash: ($, { text }) => $.evolve({ appHash: text, failure: null }),
    RequestedConnect: ($) => {
      if ($.model.connecting || $.model.connected) {
        return $.model;
      }
      const app = appKeyFrom($.model);

      return app === null
        ? $.evolve({ failure: "key-refused" })
        : $.evolve({ connecting: true, failure: null }).run(AllowLargeFiles.make({ app }));
    },
    SucceededAllowLargeFiles: ($) =>
      $.evolve({ appId: "", appHash: "", connecting: false, connected: true }),
    FailedAllowLargeFiles: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineLargeFiles.make({ thread, toolCallId }),
          );
    },
    SucceededDeclineLargeFiles: ($) => $.evolve({ declining: false }),
    FailedDeclineLargeFiles: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, model) => {
    const title = `${h.props.id}-title`;
    const busy = model.connecting || model.connected || model.declining;

    return h.form
      .class("ask", "paper", model.failure === "key-refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", TelegramLargeFilesAskMessage.RequestedConnect())
      .children(
        AskHead(
          h,
          { id: title, mark: TelegramMark(h), title: "Download big files from Telegram" },
          h.p
            .class("ask-facts")
            .children(
              "Telegram lets bots download files up to 20 MB. With your Telegram API key, Lumkin can download files up to 1 GB as your bot. You set this up once.",
            ),
        ),
        AppKeySteps(h, {
          appId: model.appId,
          appHash: model.appHash,
          updatedId: (text) => TelegramLargeFilesAskMessage.UpdatedAppId({ text }),
          updatedHash: (text) => TelegramLargeFilesAskMessage.UpdatedAppHash({ text }),
          disabled: busy,
          flag: model.failure === null ? null : failureWords[model.failure],
        }),
        model.connected
          ? Connected(h)
          : h.div.class("ask-actions").children(
              h.button
                .class("button", "quiet")
                .attr("type", "button")
                .disabled(busy)
                .on("click", TelegramLargeFilesAskMessage.RequestedDecline())
                .children(model.declining ? words.buttonsSkipping : words.buttonsNotNow),
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy || model.appId.trim() === "" || model.appHash.trim() === "")
                .children(model.connecting ? "Connecting…" : "Connect"),
            ),
      );
  },
});

export const TelegramLargeFilesAsk = TelegramLargeFilesAskNoDeps.pipe(
  Component.provide([AllowLargeFiles.layer, DeclineLargeFiles.layer]),
);
