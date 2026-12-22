import { ArrowUpRight, Check, Copy } from "lucide";
import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { GoogleStatus } from "@lumkin/api/connections/google.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark } from "#components/logos.ts";
import { AskFlag, AskHead, declineAsk, Loading, Unread } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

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
  notClientId: "That isn't a client ID from Google. It ends in .apps.googleusercontent.com.",
  failed: "That didn't go through. Check your connection, and try again.",
};

const signInAddress = "/connections/google/start";

const enableApis =
  "https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,gmailmcp.googleapis.com,calendar-json.googleapis.com,calendarmcp.googleapis.com";

const Open = <M>(h: Html.H<M>, href: string, words: string) =>
  h.a
    .class("button", "ask-open")
    .attrs({ href, target: "_blank", rel: "noreferrer" })
    .children(words, Icon(h, ArrowUpRight).class("external"));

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
    const named = adding ? "Add another Google account" : "Connect Google";
    const busy = model.saving || model.declining;

    const notNow = h.button
      .class("button", "quiet")
      .attr("type", "button")
      .disabled(busy)
      .on("click", GoogleAskMessage.RequestedDecline())
      .children(model.declining ? "Skipping…" : "Not now");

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
            h.p
              .class("ask-facts")
              .children(
                "Google doesn't let apps sign up by themselves, so Lumkin needs a client in your own Google Cloud. It's free, and you set it up once. Then you, and anyone you invite, can sign in.",
              ),
          ),
          h.ol.class("steps").children(
            h.li.children(
              Open(h, enableApis, "Turn on Gmail and Calendar"),
              h.p
                .class("ask-note")
                .children("Google asks you to make a project first. Any name will do."),
            ),
            h.li.children(
              Open(h, "https://console.cloud.google.com/auth/overview", "Set up sign-in"),
              h.p
                .class("ask-note")
                .children(
                  "Name the app Lumkin. Under Audience, pick External, then Publish app, so sign-ins don't lapse after a week.",
                ),
            ),
            h.li.children(
              Open(h, "https://console.cloud.google.com/auth/clients/create", "Make a client"),
              h.p
                .class("ask-note")
                .children(
                  "Pick Web application, tick Use this client for an AI-powered agent, and add this return address:",
                ),
              h.div.class("address").children(
                h.code.children(returnAddress),
                h.button
                  .class("button", "quiet", "copy")
                  .attrs({
                    type: "button",
                    "aria-label": model.copied ? "Copied" : "Copy the return address",
                  })
                  .on("click", GoogleAskMessage.RequestedCopy())
                  .children(Icon(h, model.copied ? Check : Copy)),
              ),
            ),
            h.li.children(
              h.p.class("ask-note").children("Paste the client's ID and secret."),
              h.input
                .class("ask-key")
                .attrs({
                  type: "text",
                  placeholder: "Client ID",
                  "aria-label": "Client ID",
                  autocomplete: "off",
                  spellcheck: "false",
                })
                .value(model.clientId)
                .disabled(busy)
                .on("input", ({ value }) => GoogleAskMessage.UpdatedClientId({ text: value })),
              h.input
                .class("ask-key")
                .attrs({
                  type: "password",
                  placeholder: "Client secret",
                  "aria-label": "Client secret",
                  autocomplete: "off",
                  spellcheck: "false",
                })
                .value(model.secret)
                .disabled(busy)
                .on("input", ({ value }) => GoogleAskMessage.UpdatedSecret({ text: value })),
            ),
          ),
          AskFlag(h, model.flag === null ? null : flagWords[model.flag]),
          h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
          h.div.class("ask-actions").children(
            notNow,
            h.button
              .class("button", "primary")
              .attr("type", "submit")
              .disabled(busy || model.clientId.trim() === "" || model.secret.trim() === "")
              .children(model.saving ? "Saving…" : "Continue"),
          ),
        );
    }

    const heading =
      account !== null ? `Sign in to ${account} again` : clientSaved ? named : "Sign in to Google";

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
              account !== null
                ? `Google stopped letting Lumkin into ${account}, as happens when access is removed or the password changes.`
                : "Lumkin can read, search, draft and label your mail, and see and change your calendar. It can't send email or delete events yet.",
            ),
          model.signingIn
            ? h.p
                .class("ask-note")
                .children(
                  `Finish signing in on Google's page, in the other tab. If Google shows an error there, ${model.canSetUp ? "check the return address on your client" : "tell whoever runs this Lumkin"}.`,
                )
            : h.p
                .class("ask-note")
                .children(
                  "Google will say it hasn't verified the app. It was made just for this Lumkin, so choose Advanced, then go on to Lumkin.",
                ),
          AskFlag(h, model.flag === null ? null : flagWords[model.flag]),
        ),
        h.div
          .class("ask-actions")
          .children(
            notNow,
            model.signingIn
              ? Open(h, signInAddress, "Open Google again")
              : h.a
                  .class("button", "google-sign-in")
                  .attrs({ href: signInAddress, target: "_blank", rel: "noreferrer" })
                  .on("click", GoogleAskMessage.RequestedSignIn())
                  .children(GoogleMark(h), "Sign in with Google"),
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
