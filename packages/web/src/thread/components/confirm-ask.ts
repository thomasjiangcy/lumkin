import { AudioLines, Check, PcCase } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { GoogleMark, Logo, ParallelMark, TelegramMark } from "#components/logos.ts";
import { Asked, wordsFor } from "#domain/asks.ts";
import { providerOf } from "#domain/providers.ts";
import { AskFlag, AskHead, declineAsk } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

export const ConfirmAskMessage = UiSchema.TaggedEnum({
  RequestedAccept: {},
  SucceededAccept: {},
  FailedAccept: {},
  RequestedDecline: {},
  SucceededDecline: {},
  FailedDecline: {},
});

export class AcceptAsk extends Command.Service<AcceptAsk>()("thread/AcceptAsk", {
  args: {
    thread: ThreadId,
    toolCallId: Schema.String,
    kind: Schema.Literals(["switch-model", "disconnect"]),
  },
  success: ConfirmAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, toolCallId, kind }) =>
        (kind === "switch-model"
          ? lumkin.model.acceptSwitch({ params: { id: thread, toolCallId } })
          : lumkin.connections.acceptDisconnect({ params: { id: thread, toolCallId } })
        ).pipe(
          Effect.catchTag("NotFound", () => Effect.void),
          Effect.match({
            onSuccess: () => ConfirmAskMessage.SucceededAccept(),
            onFailure: () => ConfirmAskMessage.FailedAccept(),
          }),
        );
    }),
  );
}

export class DeclineConfirm extends Command.Service<DeclineConfirm>()("thread/DeclineConfirm", {
  args: { thread: ThreadId, toolCallId: Schema.String },
  success: ConfirmAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => ConfirmAskMessage.SucceededDecline(),
              onFailure: () => ConfirmAskMessage.FailedDecline(),
            }),
          ),
    ),
  );
}

export const markFor = <M>(h: Html.H<M>, asked: typeof Asked.Type) => {
  if (asked.kind === "switch-model") {
    return Logo(h, providerOf[asked.to.provider]);
  }
  switch (asked.from.kind) {
    case "google":
      return GoogleMark(h);
    case "model":
      return Logo(h, providerOf[asked.from.provider]);
    case "search":
      return ParallelMark(h);
    case "transcription":
      return Icon(h, AudioLines);
    case "telegram":
      return TelegramMark(h);
    case "machine":
      return Icon(h, PcCase);
  }
};

export const ConfirmAskNoDeps = Html.component({
  name: "ConfirmAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    asked: Asked,
  }),
  model: Schema.Struct({
    accepting: Schema.Boolean,
    accepted: Schema.Boolean,
    declining: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: ConfirmAskMessage,
}).make({
  init: () => ({ accepting: false, accepted: false, declining: false, failed: false }),
  update: {
    RequestedAccept: ($) =>
      $.model.accepting || $.model.declining
        ? $.model
        : $.evolve({ accepting: true, failed: false }).run(
            AcceptAsk.make({
              thread: $.props.thread,
              toolCallId: $.props.toolCallId,
              kind: $.props.asked.kind,
            }),
          ),
    SucceededAccept: ($) => $.evolve({ accepting: false, accepted: true }),
    FailedAccept: ($) => $.evolve({ accepting: false, failed: true }),
    RequestedDecline: ($) =>
      $.model.accepting || $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclineConfirm.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDecline: ($) => $.evolve({ declining: false }),
    FailedDecline: ($) => $.evolve({ declining: false, failed: true }),
  },
  view: (h, { accepting, accepted, declining, failed }) => {
    const title = `${h.props.id}-title`;
    const said = wordsFor(h.props.asked);
    const busy = accepting || declining || accepted;

    return h.form
      .class("ask", "paper")
      .attrs({ "aria-labelledby": title })
      .on("submit", ConfirmAskMessage.RequestedAccept())
      .children(
        AskHead(
          h,
          { id: title, mark: markFor(h, h.props.asked), title: said.title },
          h.p.class("ask-facts").children(said.facts),
          said.note !== null && h.p.class("ask-note").children(said.note),
          AskFlag(h, failed ? words.cardsFailed : null),
        ),
        accepted
          ? h.div
              .class("ask-actions")
              .children(
                h.span
                  .class("connected")
                  .attr("role", "status")
                  .children(Icon(h, Check), said.accepted),
              )
          : h.div.class("ask-actions").children(
              h.button
                .class("button", "quiet")
                .attr("type", "button")
                .disabled(busy)
                .on("click", ConfirmAskMessage.RequestedDecline())
                .children(declining ? words.buttonsSkipping : words.buttonsNotNow),
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy)
                .children(accepting ? said.accepting : said.accept),
            ),
      );
  },
});

export const ConfirmAsk = ConfirmAskNoDeps.pipe(
  Component.provide([AcceptAsk.layer, DeclineConfirm.layer]),
);
