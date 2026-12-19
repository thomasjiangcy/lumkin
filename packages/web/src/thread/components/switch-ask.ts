import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi, ModelSwitch } from "@lumkin/api";
import { Check } from "#components/icons.ts";
import { Logo } from "#components/logos.ts";
import { connectionNames, onPlan, providerOf } from "#domain/providers.ts";
import { AskFlag, AskHead, declineAll } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

export const SwitchAskMessage = UiSchema.TaggedEnum({
  RequestedSwitch: {},
  SucceededSwitch: {},
  FailedSwitch: {},
  RequestedDecline: {},
  SucceededDecline: {},
  FailedDecline: {},
});

export class SwitchModel extends Command.Service<SwitchModel>()("thread/SwitchModel", {
  args: { thread: ThreadId, toolCallIds: Schema.Array(Schema.String) },
  success: SwitchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ thread, toolCallIds }) =>
        Effect.forEach(
          toolCallIds,
          (toolCallId) =>
            lumkin.model
              .acceptSwitch({ params: { id: thread, toolCallId } })
              .pipe(Effect.catchTag("NotFound", () => Effect.void)),
          { discard: true },
        ).pipe(
          Effect.match({
            onSuccess: () => SwitchAskMessage.SucceededSwitch(),
            onFailure: () => SwitchAskMessage.FailedSwitch(),
          }),
        );
    }),
  );
}

export class DeclineSwitch extends Command.Service<DeclineSwitch>()("thread/DeclineSwitch", {
  args: { thread: ThreadId, toolCallIds: Schema.Array(Schema.String) },
  success: SwitchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAll,
      (decline) =>
        ({ thread, toolCallIds }) =>
          decline(thread, toolCallIds).pipe(
            Effect.match({
              onSuccess: () => SwitchAskMessage.SucceededDecline(),
              onFailure: () => SwitchAskMessage.FailedDecline(),
            }),
          ),
    ),
  );
}

const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${connectionNames[provider]}?`
    : name === ""
      ? `Switch back to your ${connectionNames[provider]}'s own model?`
      : `Switch to ${name}?`;

export const SwitchAskNoDeps = Html.component({
  name: "SwitchAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallIds: Schema.Array(Schema.String),
    to: ModelSwitch,
  }),
  model: Schema.Struct({
    switching: Schema.Boolean,
    switched: Schema.Boolean,
    declining: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: SwitchAskMessage,
}).make({
  init: () => ({ switching: false, switched: false, declining: false, failed: false }),
  update: {
    RequestedSwitch: ($) =>
      $.model.switching || $.model.declining
        ? $.model
        : $.evolve({ switching: true, failed: false }).run(
            SwitchModel.make({ thread: $.props.thread, toolCallIds: $.props.toolCallIds }),
          ),
    SucceededSwitch: ($) => $.evolve({ switching: false, switched: true }),
    FailedSwitch: ($) => $.evolve({ switching: false, failed: true }),
    RequestedDecline: ($) =>
      $.model.switching || $.model.declining
        ? $.model
        : $.evolve({ declining: true, failed: false }).run(
            DeclineSwitch.make({ thread: $.props.thread, toolCallIds: $.props.toolCallIds }),
          ),
    SucceededDecline: ($) => $.evolve({ declining: false }),
    FailedDecline: ($) => $.evolve({ declining: false, failed: true }),
  },
  view: (h, { switching, switched, declining, failed }) => {
    const title = `${h.props.id}-title`;
    const { provider } = h.props.to;
    const busy = switching || declining || switched;

    return h.form
      .class("ask", "paper")
      .attrs({ "aria-labelledby": title })
      .on("submit", SwitchAskMessage.RequestedSwitch())
      .children(
        AskHead(
          h,
          { id: title, mark: Logo(h, providerOf[provider]), title: switchQuestion(h.props.to) },
          h.p
            .class("ask-facts")
            .children(
              `Lumkin thinks with it in every thread. Each thread's next reply reads it without the cache, which ${onPlan.has(provider) ? "uses more of your plan" : "costs more"}.`,
            ),
          AskFlag(
            h,
            failed ? "That didn't go through. Check your connection, and try again." : null,
          ),
        ),
        switched
          ? h.div
              .class("ask-actions")
              .children(
                h.span.class("connected").attr("role", "status").children(Check(h), "Switched"),
              )
          : h.div.class("ask-actions").children(
              h.button
                .class("button", "quiet")
                .attr("type", "button")
                .disabled(busy)
                .on("click", SwitchAskMessage.RequestedDecline())
                .children(declining ? "Skipping…" : "Not now"),
              h.button
                .class("button", "primary")
                .attr("type", "submit")
                .disabled(busy)
                .children(switching ? "Switching…" : "Switch"),
            ),
      );
  },
});

export const SwitchAsk = SwitchAskNoDeps.pipe(
  Component.provide([SwitchModel.layer, DeclineSwitch.layer]),
);
