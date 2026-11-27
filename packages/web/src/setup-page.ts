import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

const Outcome = Schema.Literals(["done", "unusable", "refused", "cancelled"]);

export const SetupPageMessage = UiSchema.TaggedEnum({
  ClickedCreate: {},
  CompletedCreatePasskey: { outcome: Outcome },
});

const post = (path: string, body: unknown) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const createPasskey = async (token: string): Promise<typeof Outcome.Type> => {
  const options = await post("/setup/options", { token });

  if (!options.ok) {
    return "unusable";
  }

  // Browsers turn the options to and from JSON themselves.
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(await options.json());
  const credential = await navigator.credentials.create({ publicKey });

  if (!(credential instanceof PublicKeyCredential)) {
    return "cancelled";
  }

  const saved = await post("/setup", { token, response: credential.toJSON() });

  return saved.ok ? "done" : saved.status === 403 ? "unusable" : "refused";
};

/** Has the browser make a passkey with the link's token, and gives it to Lumkin. */
export class CreatePasskey extends Command.Service<CreatePasskey>()("setup/CreatePasskey", {
  args: { token: Schema.String },
  success: SetupPageMessage,
}) {
  static readonly layer = this.toLayer(({ token }) =>
    Effect.tryPromise(() => createPasskey(token)).pipe(
      // The owner closed the browser's prompt, or Lumkin couldn't be reached.
      Effect.orElseSucceed(() => "cancelled" as const),
      Effect.map((outcome) => SetupPageMessage.CompletedCreatePasskey({ outcome })),
    ),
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
    CompletedCreatePasskey: ($, { outcome }) => $.evolve({ stage: outcome }),
  },
  view: (h, { stage }) =>
    h.main.class("page").children(
      h.h1.children("Set up Lumkin"),
      h.p.attr("role", "status").children(said[stage]),
      stage !== "done" &&
        stage !== "unusable" &&
        Button(h, {
          props: { type: "button", disabled: stage === "creating" },
          onPress: SetupPageMessage.ClickedCreate(),
        }).children("Create a passkey"),
    ),
});
