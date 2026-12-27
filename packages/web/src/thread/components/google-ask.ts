import { ArrowUpRight, Check, Copy } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { GoogleStatus } from "@lumkin/api/connections/google.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark } from "#components/logos.ts";
import { AskFlag, AskHead, declineAsk, KeyFields, Loading, Unread } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

const Flag = Schema.Literals(["notClientId", "failed"]);

export const GoogleAskMessage = UiSchema.TaggedEnum({
  SucceededReadGoogleStatus: GoogleStatus.fields,
  FailedReadGoogleStatus: {},
  RequestedRead: {},
  UpdatedClientId: { text: Schema.String },
  UpdatedSecret: { text: Schema.String },
  RequestedSave: {},
  SucceededSaveGoogleClient: {},
  FailedSaveGoogleClient: { flag: Flag },
  RequestedSetup: {},
  RequestedCopy: {},
  SucceededCopyAddress: {},
  RequestedSignIn: {},
  RequestedDecline: {},
  SucceededDeclineGoogleAsk: {},
  FailedDeclineGoogleAsk: {},
});

export class ReadGoogleStatus extends Command.Service<ReadGoogleStatus>()(
  "thread/ReadGoogleStatus",
  { args: {}, success: GoogleAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.google.status().pipe(
          Effect.match({
            onSuccess: (status) => GoogleAskMessage.SucceededReadGoogleStatus(status),
            onFailure: () => GoogleAskMessage.FailedReadGoogleStatus(),
          }),
        );
    }),
  );
}

export class SaveGoogleClient extends Command.Service<SaveGoogleClient>()(
  "thread/SaveGoogleClient",
  { args: { clientId: Schema.String, secret: Schema.String }, success: GoogleAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ clientId, secret }) =>
        lumkin.google
          .saveClient({
            payload: { clientId: clientId.trim(), secret: Redacted.make(secret.trim()) },
          })
          .pipe(
            Effect.match({
              onSuccess: () => GoogleAskMessage.SucceededSaveGoogleClient(),
              onFailure: (error) =>
                GoogleAskMessage.FailedSaveGoogleClient({
                  flag: error._tag === "BadRequest" ? "notClientId" : "failed",
                }),
            }),
          );
    }),
  );
}

export class CopyAddress extends Command.Service<CopyAddress>()("thread/CopyAddress", {
  args: { address: Schema.String },
  success: GoogleAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ address }) =>
      Effect.promise(() => navigator.clipboard.writeText(address)).pipe(
        Effect.as(GoogleAskMessage.SucceededCopyAddress()),
      ),
    ),
  );
}

export class DeclineGoogleAsk extends Command.Service<DeclineGoogleAsk>()(
  "thread/DeclineGoogleAsk",
  {
    args: { thread: ThreadId, toolCallId: Schema.String },
    success: GoogleAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => GoogleAskMessage.SucceededDeclineGoogleAsk(),
              onFailure: () => GoogleAskMessage.FailedDeclineGoogleAsk(),
            }),
          ),
    ),
  );
}

const flagWords: Readonly<Record<typeof Flag.Type, string>> = {
  notClientId: words.googleCardNotClientId,
  failed: words.cardsFailed,
};

const signInAddress = "/connections/google/start";

const enableApis =
  "https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,gmailmcp.googleapis.com,calendar-json.googleapis.com";

const Open = <M>(h: Html.H<M>, href: string, label: string) =>
  h.a
    .class("button", "ask-open")
    .attrs({ href, target: "_blank", rel: "noreferrer" })
    .children(label, Icon(h, ArrowUpRight).class("external"));

export const GoogleAskNoDeps = Html.component({
  name: "GoogleAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
    account: Schema.NullOr(Schema.String),
    returnAddress: Schema.String,
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "setup", "signIn"]),
    clientSaved: Schema.Boolean,
    canSetUp: Schema.Boolean,
    adding: Schema.Boolean,
    clientId: Schema.String,
    secret: Schema.String,
    saving: Schema.Boolean,
    copied: Schema.Boolean,
    signingIn: Schema.Boolean,
    declining: Schema.Boolean,
    flag: Schema.NullOr(Flag),
  }),
  message: GoogleAskMessage,
}).make({
  init: ($) =>
    $.set({
      step: "loading",
      clientSaved: false,
      canSetUp: false,
      adding: false,
      clientId: "",
      secret: "",
      saving: false,
      copied: false,
      signingIn: false,
      declining: false,
      flag: null,
    }).run(ReadGoogleStatus.make({})),
  update: {
    SucceededReadGoogleStatus: ($, { clientSaved, canSetUp, accounts }) =>
      $.evolve({
        step: clientSaved ? "signIn" : "setup",
        clientSaved,
        canSetUp,
        adding: accounts.length > 0,
      }),
    FailedReadGoogleStatus: ($) => $.evolve({ step: "unread" }),
    RequestedRead: ($) => $.evolve({ step: "retrying" }).run(ReadGoogleStatus.make({})),
    UpdatedClientId: ($, { text }) => $.evolve({ clientId: text, flag: null }),
    UpdatedSecret: ($, { text }) => $.evolve({ secret: text, flag: null }),
    RequestedSave: ($) =>
      $.model.saving
        ? $.model
        : !$.model.clientId.trim().endsWith(".apps.googleusercontent.com")
          ? $.evolve({ flag: "notClientId" })
          : $.evolve({ saving: true, flag: null }).run(
              SaveGoogleClient.make({ clientId: $.model.clientId, secret: $.model.secret }),
            ),
    SucceededSaveGoogleClient: ($) =>
      $.evolve({ step: "signIn", saving: false, clientId: "", secret: "" }),
    FailedSaveGoogleClient: ($, { flag }) => $.evolve({ saving: false, flag }),
    RequestedSetup: ($) => $.evolve({ step: "setup", signingIn: false, flag: null }),
    RequestedCopy: ($) => $.run(CopyAddress.make({ address: $.props.returnAddress })),
    SucceededCopyAddress: ($) => $.evolve({ copied: true }),
    RequestedSignIn: ($) => $.evolve({ signingIn: true, flag: null }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, flag: null }).run(
            DeclineGoogleAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDeclineGoogleAsk: ($) => $.evolve({ declining: false }),
    FailedDeclineGoogleAsk: ($) => $.evolve({ declining: false, flag: "failed" }),
  },
  view: (h, model) => {
    const { account, returnAddress } = h.props;
    const { adding, clientSaved } = model;
    const title = `${h.props.id}-title`;
    const named = adding
      ? words.googleCardAnother
      : words.cardsConnect({ name: words.servicesGoogle });
    const busy = model.saving || model.declining;

    const notNow = h.button
      .class("button", "quiet")
      .attr("type", "button")
      .disabled(busy)
      .on("click", GoogleAskMessage.RequestedDecline())
      .children(model.declining ? words.buttonsSkipping : words.buttonsNotNow);

    if (model.step === "loading") {
      return Loading(h);
    }
    if (model.step === "unread" || model.step === "retrying") {
      return Unread(h, {
        id: title,
        mark: GoogleMark(h),
        title: named,
        retrying: model.step === "retrying",
        retry: GoogleAskMessage.RequestedRead(),
        notNow,
      });
    }
    if (model.step === "setup") {
      return h.form
        .class("ask", "google-ask", "paper", model.flag === "notClientId" && "rejected")
        .attrs({ "aria-labelledby": title })
        .on("submit", GoogleAskMessage.RequestedSave())
        .children(
          AskHead(
            h,
            { id: title, mark: GoogleMark(h), title: named },
            h.p.class("ask-facts").children(words.googleCardNeedsClient),
          ),
          h.ol.class("steps").children(
            h.li.children(
              Open(h, enableApis, words.googleCardEnable),
              h.p.class("ask-note").children(words.googleCardEnableNote),
            ),
            h.li.children(
              Open(
                h,
                "https://console.cloud.google.com/auth/overview",
                words.googleCardSetUpSignIn,
              ),
              h.p.class("ask-note").children(words.googleCardSetUpSignInNote),
            ),
            h.li.children(
              Open(
                h,
                "https://console.cloud.google.com/auth/clients/create",
                words.googleCardMakeClient,
              ),
              h.p.class("ask-note").children(words.googleCardMakeClientNote),
              h.div.class("address").children(
                h.code.children(returnAddress),
                h.button
                  .class("button", "quiet", "copy")
                  .attrs({
                    type: "button",
                    "aria-label": model.copied ? words.buttonsCopied : words.googleCardCopyAddress,
                  })
                  .on("click", GoogleAskMessage.RequestedCopy())
                  .children(Icon(h, model.copied ? Check : Copy)),
              ),
            ),
            h.li.children(
              h.p.class("ask-note").children(words.googleCardPasteClient),
              KeyFields(h, {
                fields: [
                  {
                    name: words.googleCardClientId,
                    shown: true,
                    value: model.clientId,
                    update: (text) => GoogleAskMessage.UpdatedClientId({ text }),
                  },
                  {
                    name: words.googleCardClientSecret,
                    value: model.secret,
                    update: (text) => GoogleAskMessage.UpdatedSecret({ text }),
                  },
                ],
                disabled: busy,
                flag: model.flag === null ? null : flagWords[model.flag],
              }),
            ),
          ),

          h.div.class("ask-actions").children(
            notNow,
            h.button
              .class("button", "primary")
              .attr("type", "submit")
              .disabled(busy || model.clientId.trim() === "" || model.secret.trim() === "")
              .children(model.saving ? words.buttonsSaving : words.buttonsContinue),
          ),
        );
    }

    const heading =
      account !== null
        ? words.buttonsSignInAgain({ name: account })
        : clientSaved
          ? named
          : words.buttonsSignInTo({ name: words.servicesGoogle });

    return h.div
      .class("ask", "google-ask", "paper")
      .attrs({ "aria-labelledby": title })
      .children(
        AskHead(
          h,
          {
            id: title,
            mark: GoogleMark(h),
            title: heading,
            back: clientSaved ? false : GoogleAskMessage.RequestedSetup(),
            disabled: busy,
          },
          h.p
            .class("ask-facts")
            .children(
              account !== null ? words.googleCardAccessEnded({ account }) : words.googleCardReads,
            ),
          model.signingIn
            ? h.p
                .class("ask-note")
                .children(
                  model.canSetUp ? words.googleCardFinishOwner : words.googleCardFinishGuest,
                )
            : h.p.class("ask-note").children(words.googleCardUnverified),
          AskFlag(h, model.flag === null ? null : flagWords[model.flag]),
        ),
        h.div.class("ask-actions").children(
          notNow,
          model.signingIn
            ? Open(h, signInAddress, words.buttonsOpenAgain({ name: words.servicesGoogle }))
            : h.a
                .class("button", "google-sign-in")
                .attrs({ href: signInAddress, target: "_blank", rel: "noreferrer" })
                .on("click", GoogleAskMessage.RequestedSignIn())
                .children(GoogleMark(h), words.buttonsSignInWith({ name: words.servicesGoogle })),
        ),
      );
  },
});

export const GoogleAsk = GoogleAskNoDeps.pipe(
  Component.provide([
    ReadGoogleStatus.layer,
    SaveGoogleClient.layer,
    CopyAddress.layer,
    DeclineGoogleAsk.layer,
  ]),
);
