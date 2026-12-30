import { ArrowUpRight, AppWindow } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";
import { AskHead, DeclineAsk, KeyFields, NotNow } from "./ask.ts";

const Failure = Schema.Literals(["refused", "one-project", "unavailable", "failed"]);

export const KernelAskMessage = UiSchema.TaggedEnum({
  UpdatedKey: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectKernel: {},
  FailedConnectKernel: { failure: Failure },
  RequestedDecline: {},
  FinishedDecline: { declined: Schema.Boolean },
});

const failureOf = (tag: string): typeof Failure.Type => {
  switch (tag) {
    case "BadRequest":
      return "refused";
    case "UnprocessableEntity":
      return "one-project";
    case "ServiceUnavailable":
      return "unavailable";
    default:
      return "failed";
  }
};

export class ConnectKernel extends Command.Service<ConnectKernel>()("thread/ConnectKernel", {
  args: { key: Schema.String },
  success: KernelAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      HttpApiClient.make(LumkinApi),
      (lumkin) =>
        ({ key }) =>
          lumkin.kernel.connect({ payload: { key: Redacted.make(key.trim()) } }).pipe(
            Effect.match({
              onSuccess: () => KernelAskMessage.SucceededConnectKernel(),
              onFailure: ({ _tag }) =>
                KernelAskMessage.FailedConnectKernel({ failure: failureOf(_tag) }),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: words.kernelCardKeyRefused,
  "one-project": words.kernelCardOneProject,
  unavailable: words.cardsDidNotAnswer({ service: words.servicesBrowser }),
  failed: words.cardsFailed,
};

export const KernelAskNoDeps = Html.component({
  name: "KernelAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
  }),
  model: Schema.Struct({
    key: Schema.String,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: KernelAskMessage,
}).make({
  init: ($) => $.set({ key: "", connecting: false, declining: false, failure: null }),
  update: {
    UpdatedKey: ($, { text }) => $.evolve({ key: text, failure: null }),
    RequestedConnect: ($) =>
      $.model.connecting || $.model.key.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectKernel.make({ key: $.model.key }),
          ),
    SucceededConnectKernel: ($) => $.evolve({ key: "", connecting: false }),
    FailedConnectKernel: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }).pipe(
              Command.map((declined) => KernelAskMessage.FinishedDecline({ declined })),
            ),
          ),
    FinishedDecline: ($, { declined }) =>
      declined ? $.evolve({ declining: false }) : $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { key, connecting, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = connecting || declining;

    return h.form
      .class("ask", "paper", (failure === "refused" || failure === "one-project") && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", KernelAskMessage.RequestedConnect())
      .children(
        AskHead(
          h,
          { id: title, mark: Icon(h, AppWindow), title: words.cardsBrowser },
          h.p.class("ask-facts").children(words.kernelCardFacts),
        ),
        h.a
          .class("button", "ask-open")
          .attrs({ href: "https://dashboard.onkernel.com", target: "_blank", rel: "noreferrer" })
          .children(words.kernelCardGetKey, Icon(h, ArrowUpRight).class("external")),
        KeyFields(h, {
          fields: [
            {
              name: words.cardsPasteKey({ service: words.servicesBrowser }),
              value: key,
              update: (text) => KernelAskMessage.UpdatedKey({ text }),
            },
          ],
          disabled: busy,
          flag: failure === null ? null : failureWords[failure],
        }),
        h.div.class("ask-actions").children(
          NotNow(h, { disabled: busy, declining, click: KernelAskMessage.RequestedDecline() }),
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(busy || key.trim() === "")
            .children(connecting ? words.buttonsConnecting : words.buttonsConnect),
        ),
      );
  },
});

export const KernelAsk = KernelAskNoDeps.pipe(
  Component.provide([ConnectKernel.layer, DeclineAsk.layer]),
);
