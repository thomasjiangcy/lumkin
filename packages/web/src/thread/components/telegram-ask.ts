import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { External } from "#components/icons.ts";
import { AskFlag, Connected, declineAll } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const TelegramAskMessage = UiSchema.TaggedEnum({
  UpdatedToken: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectTelegram: {},
  FailedConnectTelegram: { failure: Failure },
  RequestedDecline: {},
  SucceededDeclineTelegramAsks: {},
  FailedDeclineTelegramAsks: {},
});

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
              onSuccess: () => TelegramAskMessage.SucceededConnectTelegram(),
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

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Telegram didn't accept that token. Copy it again from BotFather.",
  unavailable: "Telegram didn't answer. Try again in a moment.",
  failed: "That didn't go through. Check your connection, and try again.",
};

export const TelegramAskNoDeps = Html.component({
  name: "TelegramAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallIds: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    token: Schema.String,
    connecting: Schema.Boolean,
    connected: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: TelegramAskMessage,
}).make({
  init: () => ({
    token: "",
    connecting: false,
    connected: false,
    declining: false,
    failure: null,
  }),
  update: {
    UpdatedToken: ($, { text }) => $.evolve({ token: text, failure: null }),
    RequestedConnect: ($) =>
      $.model.connecting || $.model.connected || $.model.token.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectTelegram.make({ token: $.model.token }),
          ),
    SucceededConnectTelegram: ($) => $.evolve({ token: "", connecting: false, connected: true }),
    FailedConnectTelegram: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineTelegramAsks.make({ thread: $.props.thread, toolCallIds: $.props.toolCallIds }),
          ),
    SucceededDeclineTelegramAsks: ($) => $.evolve({ declining: false }),
    FailedDeclineTelegramAsks: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { token, connecting, connected, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = connecting || connected || declining;

    return h.form
      .class("ask", "paper", failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", TelegramAskMessage.RequestedConnect())
      .children(
        h.p.class("ask-title").attr("id", title).children("Connect Telegram"),
        h.p
          .class("ask-facts")
          .children(
            "You'll message Lumkin through a Telegram bot of your own. Telegram's BotFather makes one in a minute, for free.",
          ),
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({ href: "https://t.me/BotFather", target: "_blank", rel: "noreferrer" })
              .children("Open BotFather", External(h)),
            h.p
              .class("ask-note")
              .children("Send /newbot. Call it anything you like. Its username has to end in bot."),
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
              .value(token)
              .disabled(busy)
              .on("input", ({ value }) => TelegramAskMessage.UpdatedToken({ text: value })),
            AskFlag(h, failure === null ? null : failureWords[failure]),
            h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
          ),
        ),
        connected
          ? Connected(h)
          : h.div.class("ask-actions").children(
              h.button
                .class("button", "quiet")
                .attr("type", "button")
                .disabled(busy)
                .on("click", TelegramAskMessage.RequestedDecline())
                .children(declining ? "Skipping…" : "Not now"),
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy || token.trim() === "")
                .children(connecting ? "Connecting…" : "Connect"),
            ),
      );
  },
});

export const TelegramAsk = TelegramAskNoDeps.pipe(
  Component.provide([ConnectTelegram.layer, DeclineTelegramAsks.layer]),
);
