import { ArrowUpRight, AudioLines } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { AskFlag, AskHead, declineAsk } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const TranscriptionAskMessage = UiSchema.TaggedEnum({
  UpdatedAccountId: { text: Schema.String },
  UpdatedToken: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectCloudflare: {},
  FailedConnectCloudflare: { failure: Failure },
  RequestedDecline: {},
  RequestedCancel: {},
  SucceededDeclineTranscription: {},
  FailedDeclineTranscription: {},
});

export const TranscriptionAskEvents = UiSchema.TaggedEnum({ Cancelled: {} });

export class ConnectCloudflare extends Command.Service<ConnectCloudflare>()(
  "thread/ConnectCloudflare",
  {
    args: { accountId: Schema.String, token: Schema.String },
    success: TranscriptionAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ accountId, token }) =>
        lumkin.cloudflare
          .connect({
            payload: { accountId: accountId.trim(), token: Redacted.make(token.trim()) },
          })
          .pipe(
            Effect.match({
              onSuccess: () => TranscriptionAskMessage.SucceededConnectCloudflare(),
              onFailure: (error) =>
                TranscriptionAskMessage.FailedConnectCloudflare({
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

export class DeclineTranscription extends Command.Service<DeclineTranscription>()(
  "thread/DeclineTranscription",
  { args: { thread: ThreadId, toolCallId: Schema.String }, success: TranscriptionAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => TranscriptionAskMessage.SucceededDeclineTranscription(),
              onFailure: () => TranscriptionAskMessage.FailedDeclineTranscription(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Cloudflare didn't accept those. Check the account ID and token, then try again.",
  unavailable: "Cloudflare didn't answer. Try again in a moment.",
  failed: "That didn't go through. Check your connection, and try again.",
};

export const TranscriptionAskNoDeps = Html.component({
  name: "TranscriptionAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    accountId: Schema.String,
    token: Schema.String,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: TranscriptionAskMessage,
  events: TranscriptionAskEvents,
}).make({
  init: () => ({ accountId: "", token: "", connecting: false, declining: false, failure: null }),
  update: {
    UpdatedAccountId: ($, { text }) => $.evolve({ accountId: text, failure: null }),
    UpdatedToken: ($, { text }) => $.evolve({ token: text, failure: null }),
    RequestedConnect: ($) => {
      const { accountId, token, connecting } = $.model;

      return connecting || accountId.trim() === "" || token.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectCloudflare.make({ accountId, token }),
          );
    },
    SucceededConnectCloudflare: ($) => $.evolve({ accountId: "", token: "", connecting: false }),
    FailedConnectCloudflare: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) => {
      const { thread, toolCallId } = $.props;

      return $.model.declining || toolCallId === null
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineTranscription.make({ thread, toolCallId }),
          );
    },
    RequestedCancel: ($) => $.emit(TranscriptionAskEvents.Cancelled()),
    SucceededDeclineTranscription: ($) => $.evolve({ declining: false }),
    FailedDeclineTranscription: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { accountId, token, connecting, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = connecting || declining;

    return h.form
      .class("ask", "paper", failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", TranscriptionAskMessage.RequestedConnect())
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, AudioLines), title: "Let Lumkin listen to audio" },
          h.p.class("ask-facts").children("Audio is transcribed through Cloudflare Workers AI."),
        ),
        h.ol.class("steps").children(
          h.li.children(
            h.a
              .class("button", "ask-open")
              .attrs({
                href: "https://dash.cloudflare.com/?to=/:account/ai/workers-ai",
                target: "_blank",
                rel: "noreferrer",
              })
              .children("Open Workers AI", Icon(h, ArrowUpRight).class("external")),
            h.p
              .class("ask-note")
              .children(
                "Click ",
                h.strong("Use REST API"),
                ", then ",
                h.strong("Create a Workers AI API Token"),
                ".",
              ),
          ),
          h.li.children(
            h.p.class("ask-note").children("Paste your account ID and the new token."),
            h.input
              .class("ask-key")
              .attrs({
                type: "text",
                placeholder: "Account ID",
                "aria-label": "Account ID",
                autocomplete: "off",
                spellcheck: "false",
              })
              .value(accountId)
              .disabled(busy)
              .on("input", ({ value }) =>
                TranscriptionAskMessage.UpdatedAccountId({ text: value }),
              ),
            h.input
              .class("ask-key")
              .attrs({
                type: "password",
                placeholder: "API token",
                "aria-label": "API token",
                autocomplete: "off",
                spellcheck: "false",
              })
              .value(token)
              .disabled(busy)
              .on("input", ({ value }) => TranscriptionAskMessage.UpdatedToken({ text: value })),
            AskFlag(h, failure === null ? null : failureWords[failure]),
          ),
        ),
        h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(busy)
            .on(
              "click",
              h.props.toolCallId === null
                ? TranscriptionAskMessage.RequestedCancel()
                : TranscriptionAskMessage.RequestedDecline(),
            )
            .children(h.props.toolCallId === null ? "Cancel" : declining ? "Skipping…" : "Not now"),
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(busy || accountId.trim() === "" || token.trim() === "")
            .children(connecting ? "Checking…" : "Connect"),
        ),
      );
  },
});

export const TranscriptionAsk = TranscriptionAskNoDeps.pipe(
  Component.provide([ConnectCloudflare.layer, DeclineTranscription.layer]),
);
