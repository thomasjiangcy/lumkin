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
import { AppKey, appKeyFrom, AppKeySteps, halfTyped, notTyped } from "./telegram-app-key.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { around, gap } from "@lumkin/words/around.ts";
import { words } from "#words.ts";

const Pairing = Schema.Struct({
  username: Schema.String,
  groupPrivacy: Schema.Boolean,
  link: Schema.NullOr(Schema.Struct({ url: Schema.String, expiresAt: Schema.Int })),
  opened: Schema.Boolean,
  expired: Schema.Boolean,
});

const pairingWith = (username: string, groupPrivacy: boolean): typeof Pairing.Type => ({
  username,
  groupPrivacy,
  link: null,
  opened: false,
  expired: false,
});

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
  SucceededConnectTelegram: {
    username: Schema.String,
    paired: Schema.Boolean,
    groupPrivacy: Schema.Boolean,
  },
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
  refused: words.telegramCardTokenRefused,
  "key-refused": words.telegramCardKeyRefused,
  unavailable: words.cardsDidNotAnswer({ service: words.servicesTelegram }),
  failed: words.cardsFailed,
};

export const TelegramAskNoDeps = Html.component({
  name: "TelegramAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.NullOr(Schema.String),
    reconnecting: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "token"]),
    token: Schema.String,
    largeFiles: Schema.Literals(["unknown", "on", "closed", "open"]),
    appId: Schema.String,
    appHash: Schema.String,
    connecting: Schema.Boolean,
    connected: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
    replacing: Schema.NullOr(Schema.String),
    pairing: Schema.NullOr(Pairing),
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
      replacing: reconnecting,
      pairing: null,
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
        : $.evolve({ step: "token", pairing: pairingWith(bot, groupPrivacy) }).run(
            PairTelegram.make({}),
          ),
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
    SucceededConnectTelegram: ($, { username, paired, groupPrivacy }) =>
      paired
        ? $.evolve({ token: "", appId: "", appHash: "", connecting: false, connected: true })
        : $.evolve({
            token: "",
            appId: "",
            appHash: "",
            connecting: false,
            pairing: pairingWith(username, groupPrivacy),
          }).run(PairTelegram.make({})),
    FailedConnectTelegram: ($, { failure }) => $.evolve({ connecting: false, failure }),
    SucceededPairTelegram: ($, { username, link, expiresAt }) =>
      $.evolve({
        pairing: (pairing) =>
          pairing === null ? null : { ...pairing, username, link: { url: link, expiresAt } },
        failure: null,
      }),
    FailedPairTelegram: ($) => $.evolve({ failure: "failed" }),
    RequestedLink: ($) => $.evolve({ failure: null }).run(PairTelegram.make({})),
    OpenedTelegram: ($) =>
      $.evolve({
        pairing: (pairing) =>
          pairing === null ? null : { ...pairing, opened: true, expired: false },
      }),
    LinkLapsed: ($) =>
      $.evolve({
        pairing: (pairing) =>
          pairing === null
            ? null
            : { ...pairing, link: null, opened: false, expired: pairing.opened },
      }).run(PairTelegram.make({})),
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
            .children(words.buttonsCancel)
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
        title: words.cardsConnect({ name: words.servicesTelegram }),
        retrying: model.step === "retrying",
        retry: TelegramAskMessage.RequestedRead(),
        notNow,
      });
    }
    if (model.pairing !== null) {
      const { username, groupPrivacy, link, opened, expired } = model.pairing;
      const handle = `@${username}`;
      const Handle =
        link === null
          ? h.span.class("handle").children(handle)
          : h.a
              .class("handle")
              .attrs({ href: link.url, target: "_blank", rel: "noreferrer" })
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
              title: model.replacing === null ? words.telegramCardPair : words.telegramCardStartNew,
            },
            h.p
              .class("ask-facts")
              .children(
                opened
                  ? around(words.telegramCardTapStart({ bot: gap }), Handle)
                  : model.replacing === null
                    ? around(words.telegramCardOpenToPair({ bot: gap }), Handle)
                    : around(words.telegramCardOpenToStart({ bot: gap }), Handle),
              ),
            groupPrivacy &&
              h.p.class("ask-facts").children(words.telegramCardGroups({ bot: handle })),
            AskFlag(
              h,
              expired
                ? words.telegramCardLinkExpired
                : model.failure === null
                  ? null
                  : failureWords[model.failure],
            ),
          ),
          (link === null
            ? h.div.key("no-link").class("ask-actions")
            : h.div
                .key(link.url)
                .class("ask-actions")
                .onMount(
                  Lapses({ expiresAt: link.expiresAt }).pipe(
                    Mount.map(() => TelegramAskMessage.LinkLapsed()),
                  ),
                )
          ).children(
            notNow,
            link === null
              ? h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .disabled(model.failure === null)
                  .on("click", TelegramAskMessage.RequestedLink())
                  .children(
                    model.failure === null
                      ? words.buttonsOpen({ name: words.servicesTelegram })
                      : words.buttonsTryAgain,
                  )
              : h.a
                  .class("button", "primary")
                  .attrs({ href: link.url, target: "_blank", rel: "noreferrer" })
                  .on("click", TelegramAskMessage.OpenedTelegram())
                  .children(
                    opened
                      ? words.buttonsOpenAgain({ name: words.servicesTelegram })
                      : words.buttonsOpen({ name: words.servicesTelegram }),
                  ),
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
                    ...around(
                      words.telegramCardConnectAgain({ bot: gap }),
                      h.span.class("handle").children(`@${again}`),
                    ),
                  )
                : model.replacing === null
                  ? words.cardsConnect({ name: words.servicesTelegram })
                  : words.telegramCardReplace,
          },
          h.p
            .class("ask-facts")
            .children(
              again !== null
                ? words.telegramCardTokenStopped
                : model.replacing === null
                  ? words.telegramCardOwnBot
                  : around(
                      words.telegramCardCurrent({ bot: gap }),
                      h.span.class("handle").children(`@${model.replacing}`),
                    ),
            ),
        ),
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({ href: "https://t.me/BotFather", target: "_blank", rel: "noreferrer" })
              .children(
                words.buttonsOpen({ name: "BotFather" }),
                Icon(h, ArrowUpRight).class("external"),
              ),
            h.p
              .class("ask-note")
              .children(
                again !== null
                  ? words.telegramCardNewToken({ bot: `@${again}` })
                  : words.telegramCardNewBot,
              ),
          ),
          h.li.class(model.failure === "refused" && "rejected").children(
            h.p.class("ask-note").children(words.telegramCardPasteToken),
            KeyFields(h, {
              fields: [
                {
                  name: words.telegramCardToken,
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
                  h.span.children(words.telegramCardLargeFiles),
                  " ",
                  h.span.class("optional-tag").children(words.telegramCardOptional),
                ),
              h.p
                .class("ask-note")
                .children(
                  largeFiles
                    ? words.telegramCardLargeFilesOpen
                    : words.telegramCardLargeFilesClosed,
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
                      ? words.buttonsConnecting
                      : words.buttonsConnect
                    : model.connecting
                      ? words.buttonsReplacing
                      : words.buttonsReplace,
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
