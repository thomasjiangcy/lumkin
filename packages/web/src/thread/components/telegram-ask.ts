import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Clock, Duration, Effect, Redacted, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi, TelegramStatus } from "@lumkin/api";
import { External } from "#components/icons.ts";
import { AskFlag, Connected, declineAll, Loading, Unread } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const TelegramAskMessage = UiSchema.TaggedEnum({
  SucceededReadTelegramStatus: TelegramStatus.fields,
  FailedReadTelegramStatus: {},
  RequestedRead: {},
  UpdatedToken: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectTelegram: { paired: Schema.Boolean },
  FailedConnectTelegram: { failure: Failure },
  SucceededPairTelegram: { username: Schema.String, link: Schema.String, expiresAt: Schema.Int },
  FailedPairTelegram: {},
  RequestedLink: {},
  OpenedTelegram: {},
  LinkLapsed: {},
  RequestedDecline: {},
  SucceededDeclineTelegramAsks: {},
  FailedDeclineTelegramAsks: {},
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
        lumkin.connections.telegramStatus().pipe(
          Effect.match({
            onSuccess: (status) => TelegramAskMessage.SucceededReadTelegramStatus(status),
            onFailure: () => TelegramAskMessage.FailedReadTelegramStatus(),
          }),
        );
    }),
  );
}

export class ConnectTelegram extends Command.Service<ConnectTelegram>()("thread/ConnectTelegram", {
  args: { token: Schema.String },
  success: TelegramAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ token }) =>
        lumkin.connections
          .connectTelegram({ payload: { token: Redacted.make(token.trim()) } })
          .pipe(
            Effect.match({
              onSuccess: ({ paired }) => TelegramAskMessage.SucceededConnectTelegram({ paired }),
              onFailure: (error) =>
                TelegramAskMessage.FailedConnectTelegram({
                  failure:
                    error._tag === "BadRequest"
                      ? "refused"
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
        lumkin.connections.pairTelegram().pipe(
          Effect.match({
            onSuccess: (pairing) => TelegramAskMessage.SucceededPairTelegram(pairing),
            onFailure: () => TelegramAskMessage.FailedPairTelegram(),
          }),
        );
    }),
  );
}

export class DeclineTelegramAsks extends Command.Service<DeclineTelegramAsks>()(
  "thread/DeclineTelegramAsks",
  {
    args: { thread: ThreadId, toolCallIds: Schema.Array(Schema.String) },
    success: TelegramAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAll,
      (decline) =>
        ({ thread, toolCallIds }) =>
          decline(thread, toolCallIds).pipe(
            Effect.match({
              onSuccess: () => TelegramAskMessage.SucceededDeclineTelegramAsks(),
              onFailure: () => TelegramAskMessage.FailedDeclineTelegramAsks(),
            }),
          ),
    ),
  );
}

export const LinkLapses = Mount.makeStream(
  "LinkLapses",
  { args: { expiresAt: Schema.Int } },
  (_element: HTMLElement, { expiresAt }) =>
    Stream.fromEffect(
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Effect.sleep(Duration.millis(Math.max(0, expiresAt - now))),
      ),
    ),
);

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Telegram didn't accept that token. Copy it again from BotFather.",
  unavailable: "Telegram didn't answer. Try again in a moment.",
  failed: "That didn't go through. Check your connection, and try again.",
};

const expiredWords = "That link expired before Telegram heard from you. Open the new one.";

export const TelegramMark = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(
    h.path.attrs({
      fill: "#26A5E4",
      d: "M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z",
    }),
  );

export const TelegramAskNoDeps = Html.component({
  name: "TelegramAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallIds: Schema.Array(Schema.String),
    reconnecting: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "token", "pair"]),
    token: Schema.String,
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
  }),
  message: TelegramAskMessage,
  events: TelegramAskEvents,
}).make({
  init: ($) => {
    const { reconnecting } = $.props;
    const opened = $.set({
      step: reconnecting === null ? "loading" : "token",
      token: "",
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
    });

    return reconnecting === null ? opened.run(ReadTelegramStatus.make({})) : opened;
  },
  update: {
    SucceededReadTelegramStatus: ($, { bot, paired }) =>
      bot === null || paired
        ? $.evolve({ step: "token", replacing: bot })
        : $.evolve({ step: "pair", username: bot }).run(PairTelegram.make({})),
    FailedReadTelegramStatus: ($) => $.evolve({ step: "unread" }),
    RequestedRead: ($) => $.evolve({ step: "retrying" }).run(ReadTelegramStatus.make({})),
    UpdatedToken: ($, { text }) => $.evolve({ token: text, failure: null }),
    RequestedConnect: ($) =>
      $.model.connecting || $.model.connected || $.model.token.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectTelegram.make({ token: $.model.token }),
          ),
    SucceededConnectTelegram: ($, { paired }) =>
      paired
        ? $.evolve({ token: "", connecting: false, connected: true })
        : $.evolve({ token: "", connecting: false, step: "pair" }).run(PairTelegram.make({})),
    FailedConnectTelegram: ($, { failure }) => $.evolve({ connecting: false, failure }),
    SucceededPairTelegram: ($, { username, link, expiresAt }) =>
      $.evolve({ username, link, expiresAt, failure: null }),
    FailedPairTelegram: ($) => $.evolve({ failure: "failed" }),
    RequestedLink: ($) => $.evolve({ failure: null }).run(PairTelegram.make({})),
    OpenedTelegram: ($) => $.evolve({ opened: true, expired: false }),
    LinkLapsed: ($) =>
      $.evolve({ link: null, expired: $.model.opened, opened: false }).run(PairTelegram.make({})),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineTelegramAsks.make({ thread: $.props.thread, toolCallIds: $.props.toolCallIds }),
          ),
    SucceededDeclineTelegramAsks: ($) => $.evolve({ declining: false }),
    FailedDeclineTelegramAsks: ($) => $.evolve({ declining: false, failure: "failed" }),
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
            .children(model.declining ? "Skipping…" : "Not now");

    if (model.step === "loading") {
      return Loading(h);
    }
    if (model.step === "unread" || model.step === "retrying") {
      return Unread(h, {
        id: title,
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
          h.p
            .class("ask-title")
            .attr("id", title)
            .children(
              model.replacing === null ? "Pair your Telegram account" : "Start your new bot",
            ),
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
          AskFlag(
            h,
            model.expired
              ? expiredWords
              : model.failure === null
                ? null
                : failureWords[model.failure],
          ),
          (model.link === null
            ? h.div.key("no-link").class("ask-actions")
            : h.div
                .key(model.link)
                .class("ask-actions")
                .onMount(
                  LinkLapses({ expiresAt: model.expiresAt }).pipe(
                    Mount.map(() => TelegramAskMessage.LinkLapsed()),
                  ),
                )
          ).children(
            notNow,
            model.link === null
              ? h.button
                  .class("button", "telegram-open")
                  .attr("type", "button")
                  .disabled(model.failure === null)
                  .on("click", TelegramAskMessage.RequestedLink())
                  .children(TelegramMark(h), model.failure === null ? "Open Telegram" : "Try again")
              : h.a
                  .class("button", "telegram-open")
                  .attrs({ href: model.link, target: "_blank", rel: "noreferrer" })
                  .on("click", TelegramAskMessage.OpenedTelegram())
                  .children(
                    TelegramMark(h),
                    model.opened ? "Open Telegram again" : "Open Telegram",
                  ),
          ),
        );
    }

    return h.form
      .class("ask", "telegram-ask", "paper", model.failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", TelegramAskMessage.RequestedConnect())
      .children(
        h.p
          .class("ask-title")
          .attr("id", title)
          .children(
            again !== null
              ? ["Connect ", h.span.class("handle").children(`@${again}`), " again"]
              : model.replacing === null
                ? "Connect Telegram"
                : "Replace your Telegram bot",
          ),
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
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({ href: "https://t.me/BotFather", target: "_blank", rel: "noreferrer" })
              .children("Open BotFather", External(h)),
            h.p
              .class("ask-note")
              .children(
                again !== null
                  ? `Send /mybots, pick @${again}, then API Token and Revoke current token. Or send /newbot for a new bot.`
                  : "Send /newbot. Call it anything you like. Its username has to end in bot.",
              ),
          ),
          h.li.children(
            h.p.class("ask-note").children("Paste the token BotFather sends back."),
            h.input
              .class("ask-key")
              .attrs({
                type: "password",
                placeholder: "Bot token",
                "aria-label": "Bot token",
                autocomplete: "off",
                spellcheck: "false",
              })
              .value(model.token)
              .disabled(busy)
              .on("input", ({ value }) => TelegramAskMessage.UpdatedToken({ text: value })),
            AskFlag(h, model.failure === null ? null : failureWords[model.failure]),
            h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
          ),
        ),
        model.connected
          ? Connected(h)
          : h.div.class("ask-actions").children(
              notNow,
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy || model.token.trim() === "")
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
    DeclineTelegramAsks.layer,
  ]),
);
