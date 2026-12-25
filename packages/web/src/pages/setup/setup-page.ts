import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { DateTime, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import { OpenThread } from "#pages/open-thread.ts";
import { askForNew } from "#queries/passkey-reply.ts";
import { words } from "#words.ts";

const Outcome = Schema.Literals(["done", "unusable", "refused", "cancelled"]);

export const SetupPageMessage = UiSchema.TaggedEnum({
  ClickedCreate: {},
  CompletedCreatePasskey: { outcome: Outcome },
});

export class CreatePasskey extends Command.Service<CreatePasskey>()("setup/CreatePasskey", {
  args: { token: Schema.String },
  success: SetupPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ token }) =>
        Effect.gen(function* () {
          const options = yield* lumkin.setup.options({ payload: { token } });
          const response = yield* askForNew(
            PublicKeyCredential.parseCreationOptionsFromJSON(options),
          );

          yield* lumkin.setup.register({
            payload: { token, response, timeZone: DateTime.zoneMakeLocal().id },
          });

          return "done" as const;
        }).pipe(
          Effect.catchTags({
            Forbidden: () => Effect.succeed("unusable" as const),
            BadRequest: () => Effect.succeed("refused" as const),
          }),
          Effect.orElseSucceed(() => "cancelled" as const),
          Effect.map((outcome) => SetupPageMessage.CompletedCreatePasskey({ outcome })),
        );
    }),
  );
}

const Stage = Schema.Literals(["ready", "creating", "done", "unusable", "refused", "cancelled"]);

type Said = Record<typeof Stage.Type, string>;

const said: Said = {
  ready: words.setupOwner,
  creating: words.setupCreating,
  done: words.setupOwnerDone,
  unusable: words.setupOwnerUnusable,
  refused: words.passkeyRefused,
  cancelled: words.setupCancelled,
};

const saidToGuest: Said = {
  ...said,
  ready: words.setupGuest,
  done: words.setupGuestDone,
  unusable: words.setupGuestUnusable,
};

export const SetupPage = Html.component({
  name: "SetupPage",
  props: Schema.Struct({ token: Schema.String, invited: Schema.Boolean }),
  model: Schema.Struct({ stage: Stage }),
  message: SetupPageMessage,
}).make({
  init: () => ({ stage: "ready" }),
  update: {
    ClickedCreate: ($) =>
      $.model.stage === "creating"
        ? $.model
        : $.evolve({ stage: "creating" }).run(CreatePasskey.make({ token: $.props.token })),
    CompletedCreatePasskey: ($, { outcome }) =>
      outcome === "done"
        ? $.evolve({ stage: outcome }).run(OpenThread.make())
        : $.evolve({ stage: outcome }),
  },
  view: (h, { stage }) =>
    h.main.class("passkey-page").children(
      h.h1.children(h.props.invited ? words.setupInvited : words.setupTitle),
      h.p.attr("role", "status").children((h.props.invited ? saidToGuest : said)[stage]),
      stage !== "done" &&
        stage !== "unusable" &&
        Button(h, {
          props: { type: "button", disabled: stage === "creating" },
          onPress: SetupPageMessage.ClickedCreate(),
        })
          .class("button", "primary")
          .children(words.setupCreate),
    ),
});
