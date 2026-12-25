import { ArrowUpRight, ChevronRight } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { TelegramStatus } from "@lumkin/api/connections/telegram.ts";
import { Icon } from "#components/icons.ts";
import { TelegramMark } from "#components/logos.ts";
import {
  AskFlag,
  AskHead,
  Connected,
  declineAsk,
  KeyFields,
  Lapses,
  Loading,
  Unread,
} from "./ask.ts";
import {
  AppKey,
  appKeyFrom,
  AppKeySteps,
  halfTyped,
  keyRefusedWords,
  notTyped,
} from "./telegram-app-key.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

const Failure = Schema.Literals(["refused", "key-refused", "unavailable", "failed"]);

export const TelegramAskMessage = UiSchema.TaggedEnum({
  SucceededReadTelegramStatus: TelegramStatus.fields,
  FailedReadTelegramStatus: {},
  RequestedRead: {},
  UpdatedToken: { text: Schema.String },
  ToggledLargeFiles: {},
  UpdatedAppId: { text: Schema.String },
  UpdatedAppHash: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectTelegram: { paired: Schema.Boolean, groupPrivacy: Schema.Boolean },
  FailedConnectTelegram: { failure: Failure },
  SucceededPairTelegram: { username: Schema.String, link: Schema.String, expiresAt: Schema.Int },
  FailedPairTelegram: {},
  RequestedLink: {},
  OpenedTelegram: {},
  LinkLapsed: {},
  RequestedDecline: {},
  SucceededDeclineTelegramAsk: {},
  FailedDeclineTelegramAsk: {},
  RequestedCancel: {},
});

export const TelegramAskEvents = UiSchema.TaggedEnum({ Cancelled: {} });

export class ReadTelegramStatus extends Command.Service<ReadTelegramStatus>()(
  "thread/ReadTelegramStatus",
  { args: {}, success: TelegramAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.telegram.status().pipe(
          Effect.match({
            onSuccess: (status) => TelegramAskMessage.SucceededReadTelegramStatus(status),
            onFailure: () => TelegramAskMessage.FailedReadTelegramStatus(),
          }),
        );
    }),
  );
}

export class ConnectTelegram extends Command.Service<ConnectTelegram>()("thread/ConnectTelegram", {
  args: { token: Schema.String, app: Schema.optionalKey(AppKey) },
  success: TelegramAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ token, app }) =>
        lumkin.telegram
          .connect({
            payload: {
              token: Redacted.make(token.trim()),
              ...(app === undefined ? {} : { app: { id: app.id, hash: Redacted.make(app.hash) } }),
            },
          })
          .pipe(
            Effect.match({
              onSuccess: (connected) => TelegramAskMessage.SucceededConnectTelegram(connected),
              onFailure: (error) =>
                TelegramAskMessage.FailedConnectTelegram({
                  failure:
                    error._tag === "BadRequest"
                      ? "refused"
                      : error._tag === "UnprocessableEntity"
                        ? "key-refused"
                        : error._tag === "ServiceUnavailable"
                          ? "unavailable"
                          : "failed",
                }),
            }),
          );
    }),
  );
}

export class PairTelegram extends Command.Service<PairTelegram>()("thread/PairTelegram", {
  args: {},
  success: TelegramAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.telegram.pair().pipe(
          Effect.match({
            onSuccess: (pairing) => TelegramAskMessage.SucceededPairTelegram(pairing),
            onFailure: () => TelegramAskMessage.FailedPairTelegram(),
          }),
        );
    }),
  );
}

export class DeclineTelegramAsk extends Command.Service<DeclineTelegramAsk>()(
  "thread/DeclineTelegramAsk",
  {
    args: { thread: ThreadId, toolCallId: Schema.String },
    success: TelegramAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => TelegramAskMessage.SucceededDeclineTelegramAsk(),
              onFailure: () => TelegramAskMessage.FailedDeclineTelegramAsk(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Telegram didn't accept that token. Copy it again from BotFather.",
  "key-refused": keyRefusedWords,
  unavailable: "Telegram didn't answer. Try again in a moment.",
  failed: words.cardsFailed,
};

const expiredWords = "That link expired before Telegram heard from you. Open the new one.";

export const TelegramAskNoDeps = Html.component({
  name: "TelegramAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.NullOr(Schema.String),
    reconnecting: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "token", "pair"]),
    token: Schema.String,
    largeFiles: Schema.Literals(["unknown", "on", "closed", "open"]),
    appId: Schema.String,
    appHash: Schema.String,
    connecting: Schema.Boolean,
    connected: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
    username: Schema.NullOr(Schema.String),
    link: Schema.NullOr(Schema.String),
    expiresAt: Schema.Int,
    opened: Schema.Boolean,
    expired: Schema.Boolean,
    replacing: Schema.NullOr(Schema.String),
    groupPrivacy: Schema.Boolean,
  }),
  message: TelegramAskMessage,
  events: TelegramAskEvents,
}).make({
  init: ($) => {
    const { reconnecting } = $.props;
    const opened = $.set({
      step: reconnecting === null ? "loading" : "token",
      token: "",
      largeFiles: "unknown",
      appId: "",
      appHash: "",
      connecting: false,
      connected: false,
      declining: false,
      failure: null,
      username: null,
      link: null,
      expiresAt: 0,
      opened: false,
      expired: false,
      replacing: reconnecting,
      groupPrivacy: false,
    });

    return reconnecting === null ? opened.run(ReadTelegramStatus.make({})) : opened;
  },
  update: {
    SucceededReadTelegramStatus: ($, { bot, paired, largeFiles, groupPrivacy }) =>
      bot === null || paired
        ? $.evolve({
            step: "token",
            replacing: bot,
            largeFiles: largeFiles ? "on" : "closed",
          })
        : $.evolve({ step: "pair", username: bot, groupPrivacy }).run(PairTelegram.make({})),
    FailedReadTelegramStatus: ($) => $.evolve({ step: "unread" }),
    RequestedRead: ($) => $.evolve({ step: "retrying" }).run(ReadTelegramStatus.make({})),
    UpdatedToken: ($, { text }) => $.evolve({ token: text, failure: null }),
    ToggledLargeFiles: ($) =>
      $.evolve({ largeFiles: $.model.largeFiles === "open" ? "closed" : "open", failure: null }),
    UpdatedAppId: ($, { text }) => $.evolve({ appId: text, failure: null }),
    UpdatedAppHash: ($, { text }) => $.evolve({ appHash: text, failure: null }),
    RequestedConnect: ($) => {
      const { connecting, connected, token, largeFiles } = $.model;

      if (connecting || connected || token.trim() === "") {
        return $.model;
      }
      if (largeFiles !== "open" || notTyped($.model)) {
        return $.evolve({ connecting: true, failure: null }).run(ConnectTelegram.make({ token }));
      }
      const app = appKeyFrom($.model);

      return app === null
        ? $.evolve({ failure: "key-refused" })
        : $.evolve({ connecting: true, failure: null }).run(ConnectTelegram.make({ token, app }));
    },
    SucceededConnectTelegram: ($, { paired, groupPrivacy }) =>
      paired
        ? $.evolve({ token: "", appId: "", appHash: "", connecting: false, connected: true })
        : $.evolve({
            token: "",
            appId: "",
            appHash: "",
            connecting: false,
            step: "pair",
            groupPrivacy,
          }).run(PairTelegram.make({})),
    FailedConnectTelegram: ($, { failure }) => $.evolve({ connecting: false, failure }),
    SucceededPairTelegram: ($, { username, link, expiresAt }) =>
      $.evolve({ username, link, expiresAt, failure: null }),
    FailedPairTelegram: ($) => $.evolve({ failure: "failed" }),
    RequestedLink: ($) => $.evolve({ failure: null }).run(PairTelegram.make({})),
    OpenedTelegram: ($) => $.evolve({ opened: true, expired: false }),
    LinkLapsed: ($) =>
      $.evolve({ link: null, expired: $.model.opened, opened: false }).run(PairTelegram.make({})),
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining || toolCallId === null
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineTelegramAsk.make({ thread, toolCallId }),
          );
    },
    SucceededDeclineTelegramAsk: ($) => $.evolve({ declining: false }),
    FailedDeclineTelegramAsk: ($) => $.evolve({ declining: false, failure: "failed" }),
    RequestedCancel: ($) => $.emit(TelegramAskEvents.Cancelled()),
  },
  view: (h, model) => {
    const title = `${h.props.id}-title`;
    const busy = model.connecting || model.connected || model.declining;

    const again = h.props.reconnecting;

    const notNow =
      again !== null
        ? h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(busy)
            .on("click", TelegramAskMessage.RequestedCancel())
            .children("Cancel")
        : h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(busy)
            .on("click", TelegramAskMessage.RequestedDecline())
            .children(model.declining ? words.buttonsSkipping : words.buttonsNotNow);

    if (model.step === "loading") {
      return Loading(h);
    }
    if (model.step === "unread" || model.step === "retrying") {
      return Unread(h, {
        id: title,
        mark: TelegramMark(h),
        title: "Connect Telegram",
        retrying: model.step === "retrying",
        retry: TelegramAskMessage.RequestedRead(),
        notNow,
      });
    }
    if (model.step === "pair") {
      const handle = `@${model.username ?? ""}`;
      const Handle =
        model.link === null
          ? h.span.class("handle").children(handle)
          : h.a
              .class("handle")
              .attrs({ href: model.link, target: "_blank", rel: "noreferrer" })
              .on("click", TelegramAskMessage.OpenedTelegram())
              .children(handle);

      return h.div
        .class("ask", "telegram-ask", "paper")
        .attrs({ "aria-labelledby": title })
        .children(
          AskHead(
            h,
            {
              id: title,
              mark: TelegramMark(h),
              title: model.replacing === null ? "Pair your Telegram account" : "Start your new bot",
            },
            h.p
              .class("ask-facts")
              .children(
                model.opened
                  ? ["Tap Start in ", Handle, ". This card closes once Lumkin hears from you."]
                  : model.replacing === null
                    ? [
                        "Open ",
                        Handle,
                        " and tap Start, so Lumkin knows which Telegram account is yours.",
                      ]
                    : [
                        "Open ",
                        Handle,
                        " and tap Start. Telegram only lets a bot message you once you have.",
                      ],
              ),
            model.groupPrivacy &&
              h.p
                .class("ask-facts")
                .children(
                  `To use it in groups too, send /setprivacy to BotFather, pick ${handle}, then Disable.`,
                ),
            AskFlag(
              h,
              model.expired
                ? expiredWords
                : model.failure === null
                  ? null
                  : failureWords[model.failure],
            ),
          ),
          (model.link === null
            ? h.div.key("no-link").class("ask-actions")
            : h.div
                .key(model.link)
                .class("ask-actions")
                .onMount(
                  Lapses({ expiresAt: model.expiresAt }).pipe(
                    Mount.map(() => TelegramAskMessage.LinkLapsed()),
                  ),
                )
          ).children(
            notNow,
            model.link === null
              ? h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .disabled(model.failure === null)
                  .on("click", TelegramAskMessage.RequestedLink())
                  .children(model.failure === null ? "Open Telegram" : "Try again")
              : h.a
                  .class("button", "primary")
                  .attrs({ href: model.link, target: "_blank", rel: "noreferrer" })
                  .on("click", TelegramAskMessage.OpenedTelegram())
                  .children(model.opened ? "Open Telegram again" : "Open Telegram"),
          ),
        );
    }

    const largeFiles = model.largeFiles === "open";
    const flag = model.failure === null ? null : failureWords[model.failure];

    return h.form
      .class("ask", "telegram-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .on("submit", TelegramAskMessage.RequestedConnect())
      .children(
        AskHead(
          h,
          {
            id: title,
            mark: TelegramMark(h),
            title:
              again !== null
                ? h.span.children(
                    "Connect ",
                    h.span.class("handle").children(`@${again}`),
                    " again",
                  )
                : model.replacing === null
                  ? "Connect Telegram"
                  : "Replace your Telegram bot",
          },
          h.p
            .class("ask-facts")
            .children(
              again !== null
                ? "Telegram stopped accepting its token. BotFather gives you a new one, or you can make a new bot."
                : model.replacing === null
                  ? "You'll message Lumkin through a Telegram bot of your own. Telegram's BotFather makes one in a minute, for free."
                  : [
                      "You talk to Lumkin through ",
                      h.span.class("handle").children(`@${model.replacing}`),
                      " now. A new bot takes its place, and the old one goes quiet.",
                    ],
            ),
        ),
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({ href: "https://t.me/BotFather", target: "_blank", rel: "noreferrer" })
              .children("Open BotFather", Icon(h, ArrowUpRight).class("external")),
            h.p
              .class("ask-note")
              .children(
                again !== null
                  ? `Send /mybots, pick @${again}, then API Token and Revoke current token. Or send /newbot for a new bot.`
                  : "Send /newbot. Call it anything you like. Its username has to end in bot.",
              ),
          ),
          h.li.class(model.failure === "refused" && "rejected").children(
            h.p.class("ask-note").children("Paste the token BotFather sends back."),
            KeyFields(h, {
              fields: [
                {
                  name: "Bot token",
                  value: model.token,
                  update: (text) => TelegramAskMessage.UpdatedToken({ text }),
                },
              ],
              disabled: busy,
              flag: model.failure === "key-refused" ? null : flag,
            }),
          ),
        ),
        (model.largeFiles === "closed" || largeFiles) &&
          h.div
            .class("optional", largeFiles && "open", model.failure === "key-refused" && "rejected")
            .children(
              h.button
                .class("optional-head")
                .attrs({ type: "button", "aria-expanded": String(largeFiles) })
                .disabled(busy)
                .on("click", TelegramAskMessage.ToggledLargeFiles())
                .children(
                  Icon(h, ChevronRight),
                  h.span.children("Download files over 20 MB"),
                  " ",
                  h.span.class("optional-tag").children("Optional"),
                ),
              h.p
                .class("ask-note")
                .children(
                  largeFiles
                    ? "Telegram lets bots download files up to 20 MB. With your Telegram API key, Lumkin can download files up to 1 GB, like long videos and recordings."
                    : "Needs your Telegram API key. You can also add it later, when a big file comes in.",
                ),
              largeFiles &&
                AppKeySteps(h, {
                  appId: model.appId,
                  appHash: model.appHash,
                  updatedId: (text) => TelegramAskMessage.UpdatedAppId({ text }),
                  updatedHash: (text) => TelegramAskMessage.UpdatedAppHash({ text }),
                  disabled: busy,
                  flag: model.failure === "key-refused" ? flag : null,
                }),
            ),
        model.connected
          ? Connected(h)
          : h.div.class("ask-actions").children(
              notNow,
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy || model.token.trim() === "" || (largeFiles && halfTyped(model)))
                .children(
                  model.replacing === null || again !== null
                    ? model.connecting
                      ? "Connecting…"
                      : "Connect"
                    : model.connecting
                      ? "Replacing…"
                      : "Replace",
                ),
            ),
      );
  },
});

export const TelegramAsk = TelegramAskNoDeps.pipe(
  Component.provide([
    ReadTelegramStatus.layer,
    ConnectTelegram.layer,
    PairTelegram.layer,
    DeclineTelegramAsk.layer,
  ]),
);
