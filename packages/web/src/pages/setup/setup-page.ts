import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { RegistrationResponse } from "@lumkin/api/login.ts";

import { OpenConversation } from "#pages/open-conversation.ts";

const Outcome = Schema.Literals(["done", "unusable", "refused", "cancelled"]);

export const SetupPageMessage = UiSchema.TaggedEnum({
  ClickedCreate: {},
  CompletedCreatePasskey: { outcome: Outcome },
});

/** Has the browser make a passkey with the link's token, and gives it to Lumkin. */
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
          // Browsers turn the options to and from JSON themselves.
          const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options);
          const credential = yield* Effect.tryPromise(() =>
            navigator.credentials.create({ publicKey }),
          );

          if (!(credential instanceof PublicKeyCredential)) {
            return "cancelled" as const;
          }

          // The browser's types for it are loose, so it's checked against what Lumkin takes.
          const response = yield* Schema.decodeUnknownEffect(RegistrationResponse)(
            credential.toJSON(),
          );

          yield* lumkin.setup.register({ payload: { token, response } });

          return "done" as const;
        }).pipe(
          Effect.catchTags({
            Forbidden: () => Effect.succeed("unusable" as const),
            BadRequest: () => Effect.succeed("refused" as const),
          }),
          // The owner closed the browser's prompt, or Lumkin couldn't be reached.
          Effect.orElseSucceed(() => "cancelled" as const),
          Effect.map((outcome) => SetupPageMessage.CompletedCreatePasskey({ outcome })),
        );
    }),
  );
}

const Stage = Schema.Literals(["ready", "creating", "done", "unusable", "refused", "cancelled"]);

const said: Record<typeof Stage.Type, string> = {
  ready: "Create a passkey to become Lumkin's owner.",
  creating: "Follow your browser's steps to make a passkey.",
  done: "Done. You're Lumkin's owner, and signed in.",
  unusable:
    "This link doesn't work. It may have expired or been used. Run lumkin init for a new one.",
  refused: "That passkey wasn't accepted. Try again.",
  cancelled: "No passkey was made. Try again.",
};

/** Makes the owner's passkey from the link `lumkin init` printed. */
export const SetupPage = Html.component({
  name: "SetupPage",
  props: Schema.Struct({ token: Schema.String }),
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
        ? $.evolve({ stage: outcome }).run(OpenConversation.make())
        : $.evolve({ stage: outcome }),
  },
  view: (h, { stage }) =>
    h.main.class("passkey-page").children(
      h.h1.children("Set up Lumkin"),
      h.p.attr("role", "status").children(said[stage]),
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
