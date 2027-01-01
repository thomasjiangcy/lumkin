import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";

import { OpenThread } from "#pages/open-thread.ts";
import { askForNew } from "#queries/passkey-reply.ts";
import { words } from "#words.ts";

const Outcome = Schema.Literals(["done", "unusable", "refused", "cancelled", "has-passkey"]);

export const AddDevicePageMessage = UiSchema.TaggedEnum({
  ClickedCreate: {},
  CompletedAddDevice: { outcome: Outcome },
});

export class AddDevice extends Command.Service<AddDevice>()("add-device/AddDevice", {
  args: { code: Schema.String },
  success: AddDevicePageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const { signIn } = yield* HttpApiClient.make(LumkinApi);

      return ({ code }) =>
        Effect.gen(function* () {
          const options = yield* signIn.addingOptions({ payload: { code } });
          const response = yield* askForNew(
            PublicKeyCredential.parseCreationOptionsFromJSON(options),
          );

          yield* signIn.addDevice({ payload: { code, response } });

          return "done" as const;
        }).pipe(
          Effect.catchTags({
            Forbidden: () => Effect.succeed("unusable" as const),
            BadRequest: () => Effect.succeed("refused" as const),
            HasPasskey: () => Effect.succeed("has-passkey" as const),
          }),
          Effect.orElseSucceed(() => "cancelled" as const),
          Effect.map((outcome) => AddDevicePageMessage.CompletedAddDevice({ outcome })),
        );
    }),
  );
}

const Stage = Schema.Literals(["ready", "creating", ...Outcome.literals]);

const said: Record<typeof Stage.Type, string> = {
  ready: words.addDevicePageReady,
  creating: words.setupCreating,
  done: words.addDevicePageDone,
  unusable: words.setupGuestUnusable,
  refused: words.passkeyRefused,
  cancelled: words.setupCancelled,
  "has-passkey": words.addDevicePageHasPasskey,
};

export const AddDevicePage = Html.component({
  name: "AddDevicePage",
  props: Schema.Struct({ code: Schema.String }),
  model: Schema.Struct({ stage: Stage }),
  message: AddDevicePageMessage,
}).make({
  init: () => ({ stage: "ready" }),
  update: {
    ClickedCreate: ($) =>
      $.model.stage === "creating"
        ? $.model
        : $.evolve({ stage: "creating" }).run(AddDevice.make({ code: $.props.code })),
    CompletedAddDevice: ($, { outcome }) =>
      outcome === "done"
        ? $.evolve({ stage: outcome }).run(OpenThread.make())
        : $.evolve({ stage: outcome }),
  },
  view: (h, { stage }) =>
    h.main.class("passkey-page").children(
      h.h1.children(words.addDevicePageTitle),
      h.p.attr("role", "status").children(said[stage]),
      stage === "has-passkey"
        ? h.a.class("button", "primary").attr("href", "/sign-in").children(words.buttonsSignIn)
        : stage !== "done" &&
            stage !== "unusable" &&
            Button(h, {
              props: { type: "button", disabled: stage === "creating" },
              onPress: AddDevicePageMessage.ClickedCreate(),
            })
              .class("button", "primary")
              .children(words.setupCreate),
    ),
});
