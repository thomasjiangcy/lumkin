import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { AuthenticationResponse } from "@lumkin/api/login.ts";

import { OpenConversation } from "#pages/open-conversation.ts";

const Outcome = Schema.Literals(["done", "refused", "cancelled"]);

export const SignInPageMessage = UiSchema.TaggedEnum({
  ClickedSignIn: {},
  CompletedUsePasskey: { outcome: Outcome },
});

/** Has the browser use one of the owner's passkeys, and gives its answer to Lumkin. */
export class UsePasskey extends Command.Service<UsePasskey>()("sign-in/UsePasskey", {
  success: SignInPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        Effect.gen(function* () {
          const options = yield* lumkin.signIn.options();
          // Browsers turn the options to and from JSON themselves.
          const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options);
          const credential = yield* Effect.tryPromise(() =>
            navigator.credentials.get({ publicKey }),
          );

          if (!(credential instanceof PublicKeyCredential)) {
            return "cancelled" as const;
          }

          // The browser's types for it are loose, so it's checked against what Lumkin takes.
          const response = yield* Schema.decodeUnknownEffect(AuthenticationResponse)(
            credential.toJSON(),
          );

          yield* lumkin.signIn.signIn({ payload: { response } });

          return "done" as const;
        }).pipe(
          Effect.catchTags({ BadRequest: () => Effect.succeed("refused" as const) }),
          // The owner closed the browser's prompt, or Lumkin couldn't be reached.
          Effect.orElseSucceed(() => "cancelled" as const),
          Effect.map((outcome) => SignInPageMessage.CompletedUsePasskey({ outcome })),
        );
    }),
  );
}

const Stage = Schema.Literals(["ready", "signing-in", "done", "refused", "cancelled"]);

const said: Record<typeof Stage.Type, string> = {
  ready: "Sign in with your passkey.",
  "signing-in": "Follow your browser's steps to sign in.",
  done: "Signed in.",
  refused: "That passkey wasn't accepted. Try again.",
  cancelled: "No passkey was used. Try again.",
};

/** Signs Lumkin's owner in with a passkey. */
export const SignInPage = Html.component({
  name: "SignInPage",
  model: Schema.Struct({ stage: Stage }),
  message: SignInPageMessage,
}).make({
  init: () => ({ stage: "ready" }),
  update: {
    ClickedSignIn: ($) =>
      $.model.stage === "signing-in"
        ? $.model
        : $.evolve({ stage: "signing-in" }).run(UsePasskey.make()),
    CompletedUsePasskey: ($, { outcome }) =>
      outcome === "done"
        ? $.evolve({ stage: outcome }).run(OpenConversation.make())
        : $.evolve({ stage: outcome }),
  },
  view: (h, { stage }) =>
    h.main.class("passkey-page").children(
      h.h1.children("Sign in to Lumkin"),
      h.p.attr("role", "status").children(said[stage]),
      stage !== "done" &&
        Button(h, {
          props: { type: "button", disabled: stage === "signing-in" },
          onPress: SignInPageMessage.ClickedSignIn(),
        })
          .class("button", "primary")
          .children("Sign in"),
    ),
});
