import { Command, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { AppSecret } from "@lumkin/api/login.ts";

import { usePasskey } from "#queries/use-passkey.ts";
import { words } from "#words.ts";

const Stage = Schema.Literals([
  "ready",
  "approving",
  "done",
  "refused",
  "cancelled",
  "declined",
  "unusable",
]);

export const ConnectAppPageMessage = UiSchema.TaggedEnum({
  ClickedUsePasskey: {},
  ClickedNotNow: {},
  ClickedOpen: {},
  Approved: { code: Schema.String },
  NotApproved: { why: Stage.pick(["refused", "cancelled"]) },
});

export class ApproveApp extends Command.Service<ApproveApp>()("connect-app/ApproveApp", {
  args: { challenge: Schema.String },
  success: ConnectAppPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const passkey = yield* usePasskey;

      return ({ challenge }) =>
        passkey.pipe(
          Effect.flatMap((response) =>
            lumkin.signIn.approveApp({ payload: { response, challenge } }),
          ),
          Effect.map(({ code }) => ConnectAppPageMessage.Approved({ code })),
          Effect.catchTags({
            BadRequest: () => Effect.succeed(ConnectAppPageMessage.NotApproved({ why: "refused" })),
          }),
          Effect.orElseSucceed(() => ConnectAppPageMessage.NotApproved({ why: "cancelled" })),
        );
    }),
  );
}

export class ReturnToApp extends Command.Service<ReturnToApp>()("connect-app/ReturnToApp", {
  args: { code: Schema.String, state: Schema.String },
}) {
  static readonly layer = this.toLayer(({ code, state }) =>
    Effect.sync(() =>
      location.assign(`lumkin://connected?${new URLSearchParams({ code, state }).toString()}`),
    ),
  );
}

const said: Record<typeof Stage.Type, string> = {
  ready: words.connectAppPageReady,
  approving: words.appCardFollowBrowser,
  done: words.connectAppPageDone,
  refused: words.passkeyRefused,
  cancelled: words.passkeyNotUsed,
  declined: words.connectAppPageDeclined,
  unusable: words.connectAppPageUnusable,
};

export const ConnectAppPage = Html.component({
  name: "ConnectAppPage",
  props: Schema.Struct({ challenge: Schema.String, state: Schema.String }),
  model: Schema.Struct({ stage: Stage, code: Schema.String }),
  message: ConnectAppPageMessage,
}).make({
  init: ($) => ({
    stage: [$.props.challenge, $.props.state].every(Schema.is(AppSecret)) ? "ready" : "unusable",
    code: "",
  }),
  update: {
    ClickedUsePasskey: ($) =>
      $.model.stage === "approving"
        ? $.model
        : $.evolve({ stage: "approving" }).run(ApproveApp.make({ challenge: $.props.challenge })),
    ClickedNotNow: ($) => $.evolve({ stage: "declined" }),
    ClickedOpen: ($) => $.run(ReturnToApp.make({ code: $.model.code, state: $.props.state })),
    Approved: ($, { code }) =>
      $.evolve({ stage: "done", code }).run(ReturnToApp.make({ code, state: $.props.state })),
    NotApproved: ($, { why }) => $.evolve({ stage: why }),
  },
  view: (h, { stage }) => {
    const asking = !["done", "declined", "unusable"].includes(stage);

    return h.main.class("passkey-page").children(
      h.h1.children(words.connectAppPageTitle),
      h.p.attr("role", "status").children(said[stage]),
      asking &&
        h.div.class("passkey-actions").children(
          Button(h, {
            props: { type: "button", disabled: stage === "approving" },
            onPress: ConnectAppPageMessage.ClickedUsePasskey(),
          })
            .class("button", "primary")
            .children(words.appCardUsePasskey),
          Button(h, {
            props: { type: "button", disabled: stage === "approving" },
            onPress: ConnectAppPageMessage.ClickedNotNow(),
          })
            .class("button", "quiet")
            .children(words.buttonsNotNow),
        ),
      stage === "done" &&
        Button(h, { props: { type: "button" }, onPress: ConnectAppPageMessage.ClickedOpen() })
          .class("button", "primary")
          .children(words.connectAppPageOpen),
    );
  },
});
