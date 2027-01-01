import { Command, Mount, UiSchema } from "@effect/ui";
import { Button } from "@effect/ui-kit";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Base64Url32 } from "@lumkin/api/login.ts";

import { usePasskey } from "#queries/use-passkey.ts";
import { Lapses } from "#thread/components/ask.ts";
import { words } from "#words.ts";

const Stage = Schema.Literals([
  "ready",
  "approving",
  "done",
  "lapsed",
  "refused",
  "cancelled",
  "failed",
  "declined",
  "unusable",
]);

const Problem = Stage.pick(["refused", "cancelled", "failed"]);

const Approval = Schema.Struct({ code: Schema.String, expiresAt: Schema.Int });

export const ConnectAppPageMessage = UiSchema.TaggedEnum({
  ClickedUsePasskey: {},
  ClickedNotNow: {},
  ClickedOpen: {},
  Approved: Approval.fields,
  CodeLapsed: {},
  NotApproved: { why: Problem },
});

export class ApproveApp extends Command.Service<ApproveApp>()("connect-app/ApproveApp", {
  args: { challenge: Schema.String },
  success: ConnectAppPageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);
      const passkey = yield* usePasskey;
      const notApproved = (why: typeof Problem.Type) =>
        Effect.succeed(ConnectAppPageMessage.NotApproved({ why }));

      return ({ challenge }) =>
        passkey.pipe(
          Effect.flatMap((response) =>
            lumkin.signIn.approveApp({ payload: { response, challenge } }),
          ),
          Effect.map((approval) => ConnectAppPageMessage.Approved(approval)),
          Effect.catchTags({
            NoPasskeyUsed: () => notApproved("cancelled"),
            BadRequest: () => notApproved("refused"),
          }),
          Effect.catch(() => notApproved("failed")),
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
  approving: words.deviceCardFollowBrowser,
  done: words.connectAppPageFinish,
  lapsed: words.cardPageClose,
  refused: words.passkeyRefused,
  cancelled: words.passkeyNotUsed,
  failed: words.cardsUnanswered,
  declined: words.connectAppPageDeclined,
  unusable: words.connectAppPageUnusable,
};

export const ConnectAppPage = Html.component({
  name: "ConnectAppPage",
  props: Schema.Struct({ challenge: Schema.String, state: Schema.String }),
  model: Schema.Struct({ stage: Stage, approval: Schema.NullOr(Approval) }),
  message: ConnectAppPageMessage,
}).make({
  init: ($) => ({
    stage: [$.props.challenge, $.props.state].every(Schema.is(Base64Url32)) ? "ready" : "unusable",
    approval: null,
  }),
  update: {
    ClickedUsePasskey: ($) =>
      $.model.stage === "approving"
        ? $.model
        : $.evolve({ stage: "approving" }).run(ApproveApp.make({ challenge: $.props.challenge })),
    ClickedNotNow: ($) => $.evolve({ stage: "declined" }),
    ClickedOpen: ($) =>
      $.model.approval === null
        ? $.model
        : $.run(ReturnToApp.make({ code: $.model.approval.code, state: $.props.state })),
    Approved: ($, { code, expiresAt }) =>
      $.evolve({ stage: "done", approval: { code, expiresAt } }).run(
        ReturnToApp.make({ code, state: $.props.state }),
      ),
    CodeLapsed: ($) => $.evolve({ stage: "lapsed", approval: null }),
    NotApproved: ($, { why }) => $.evolve({ stage: why }),
  },
  view: (h, { stage, approval }) => {
    const asking = !["done", "lapsed", "declined", "unusable"].includes(stage);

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
            .children(words.deviceCardUsePasskey),
          Button(h, {
            props: { type: "button", disabled: stage === "approving" },
            onPress: ConnectAppPageMessage.ClickedNotNow(),
          })
            .class("button", "quiet")
            .children(words.buttonsNotNow),
        ),
      approval !== null &&
        Button(h, { props: { type: "button" }, onPress: ConnectAppPageMessage.ClickedOpen() })
          .class("button", "primary")
          .onMount(
            Lapses({ expiresAt: approval.expiresAt }).pipe(
              Mount.map(() => ConnectAppPageMessage.CodeLapsed()),
            ),
          )
          .children(words.connectAppPageOpen),
    );
  },
});
