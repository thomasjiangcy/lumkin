import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import { OpenThread } from "#pages/open-thread.ts";
import { usePasskey } from "#queries/use-passkey.ts";
import { words } from "#words.ts";

const Outcome = Schema.Literals(["done", "refused", "cancelled"]);

export const SignInPageMessage = UiSchema.TaggedEnum({
  ClickedSignIn: {},
  CompletedUsePasskey: { outcome: Outcome },
});

export class UsePasskey extends Command.Service<UsePasskey>()("sign-in/UsePasskey", {
  success: SignInPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const passkey = yield* usePasskey;

      return () =>
        passkey.pipe(
          Effect.flatMap((response) => lumkin.signIn.signIn({ payload: { response } })),
          Effect.as("done" as const),
          Effect.catchTags({ BadRequest: () => Effect.succeed("refused" as const) }),
          Effect.orElseSucceed(() => "cancelled" as const),
          Effect.map((outcome) => SignInPageMessage.CompletedUsePasskey({ outcome })),
        );
    }),
  );
}

const Stage = Schema.Literals(["ready", "signing-in", "done", "refused", "cancelled"]);

const said: Record<typeof Stage.Type, string> = {
  ready: words.signInPageReady,
  "signing-in": words.signInPageSigningIn,
  done: words.signInPageDone,
  refused: words.passkeyRefused,
  cancelled: words.passkeyNotUsed,
};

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
        ? $.evolve({ stage: outcome }).run(OpenThread.make())
        : $.evolve({ stage: outcome }),
  },
  view: (h, { stage }) =>
    h.main.class("passkey-page").children(
      h.h1.children(words.buttonsSignInTo({ name: "Lumkin" })),
      h.p.attr("role", "status").children(said[stage]),
      stage !== "done" &&
        Button(h, {
          props: { type: "button", disabled: stage === "signing-in" },
          onPress: SignInPageMessage.ClickedSignIn(),
        })
          .class("button", "primary")
          .children(words.buttonsSignIn),
    ),
});
