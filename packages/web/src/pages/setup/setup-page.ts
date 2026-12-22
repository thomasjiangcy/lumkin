import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { DateTime, Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { RegistrationResponse } from "@lumkin/api/login.ts";

import { OpenThread } from "#pages/open-thread.ts";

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
          const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options);
          const credential = yield* Effect.tryPromise(() =>
            navigator.credentials.create({ publicKey }),
          );

          if (!(credential instanceof PublicKeyCredential)) {
            return "cancelled" as const;
          }

          const response = yield* Schema.decodeUnknownEffect(RegistrationResponse)(
            credential.toJSON(),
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
  ready: "Create a passkey to become Lumkin's owner.",
  creating: "Follow your browser's steps to make a passkey.",
  done: "Done. You're Lumkin's owner, and signed in.",
  unusable:
    "This link doesn't work. It may have expired or been used. Run lumkin init for a new one.",
  refused: "That passkey wasn't accepted. Try again.",
  cancelled: "No passkey was made. Try again.",
};

const saidToGuest: Said = {
  ...said,
  ready: "Create a passkey to get a Lumkin of your own. Whoever runs it could open your files.",
  done: "Done. This Lumkin is yours, and you're signed in.",
  unusable: "This link doesn't work. It may have expired or been used. Ask for a new one.",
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
      h.h1.children(h.props.invited ? "You're invited to Lumkin" : "Set up Lumkin"),
      h.p.attr("role", "status").children((h.props.invited ? saidToGuest : said)[stage]),
      stage !== "done" &&
        stage !== "unusable" &&
        Button(h, {
          props: { type: "button", disabled: stage === "creating" },
          onPress: SetupPageMessage.ClickedCreate(),
        })
          .class("button", "primary")
          .children("Create a passkey"),
    ),
});
