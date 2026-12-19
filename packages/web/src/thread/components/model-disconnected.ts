import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { ModelProvider } from "@lumkin/api/providers.ts";
import { Logo } from "#components/logos.ts";
import { connectionNames } from "#domain/providers.ts";
import { Disconnected } from "./disconnected.ts";

const eitherOf = new Intl.ListFormat("en", { type: "disjunction" });

export const ModelDisconnectedMessage = UiSchema.TaggedEnum({
  RequestedReconnect: {},
  RequestedUse: { provider: ModelProvider },
  SucceededUse: {},
  FailedUse: {},
});

export const ModelDisconnectedEvents = UiSchema.TaggedEnum({ Reconnecting: {} });

export class UseModel extends Command.Service<UseModel>()("thread/UseModel", {
  args: { provider: ModelProvider },
  success: ModelDisconnectedMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ provider }) =>
        lumkin.connections.useModel({ payload: { provider } }).pipe(
          Effect.match({
            onSuccess: () => ModelDisconnectedMessage.SucceededUse(),
            onFailure: () => ModelDisconnectedMessage.FailedUse(),
          }),
        );
    }),
  );
}

export const ModelDisconnectedNoDeps = Html.component({
  name: "ModelDisconnected",
  props: Schema.Struct({
    provider: ModelProvider,
    others: Schema.Array(ModelProvider),
  }),
  model: Schema.Struct({
    switchingTo: Schema.NullOr(ModelProvider),
    failed: Schema.Boolean,
  }),
  message: ModelDisconnectedMessage,
  events: ModelDisconnectedEvents,
}).make({
  init: () => ({ switchingTo: null, failed: false }),
  update: {
    RequestedReconnect: ($) => $.emit(ModelDisconnectedEvents.Reconnecting()),
    RequestedUse: ($, { provider }) =>
      $.model.switchingTo === null
        ? $.evolve({ switchingTo: provider, failed: false }).run(UseModel.make({ provider }))
        : $.model,
    SucceededUse: ($) => $.model,
    FailedUse: ($) => $.evolve({ switchingTo: null, failed: true }),
  },
  view: (h, { switchingTo, failed }) => {
    const { provider, others } = h.props;

    return Disconnected(h, {
      key: "model-disconnected",
      mark: Logo(
        h,
        provider === "claude_plan" || provider === "anthropic_api" ? "anthropic" : "openai",
      ),
      name: connectionNames[provider],
      meaning:
        others.length === 0
          ? "Lumkin can't reply anywhere until you reconnect."
          : `Lumkin can't reply anywhere until you reconnect or switch to your ${eitherOf.format(others.map((other) => connectionNames[other]))}.`,
      flag: failed ? "That didn't go through. Check your connection, and try again." : null,
      disabled: switchingTo !== null,
      others: others.map((other) =>
        h.button
          .key(other)
          .class("button", "quiet")
          .attr("type", "button")
          .disabled(switchingTo !== null)
          .on("click", ModelDisconnectedMessage.RequestedUse({ provider: other }))
          .children(switchingTo === other ? "Switching…" : `Switch to ${connectionNames[other]}`),
      ),
      reconnect: ModelDisconnectedMessage.RequestedReconnect(),
    });
  },
});

export const ModelDisconnected = ModelDisconnectedNoDeps.pipe(Component.provide([UseModel.layer]));
