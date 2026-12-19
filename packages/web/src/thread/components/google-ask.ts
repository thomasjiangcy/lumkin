import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { GoogleStatus } from "@lumkin/api/connections/google.ts";
import { Check, External } from "#components/icons.ts";
import { AskFlag, AskHead, declineAll, Loading, Unread } from "./ask.ts";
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
  SucceededDeclineGoogleAsks: {},
  FailedDeclineGoogleAsks: {},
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

export class DeclineGoogleAsks extends Command.Service<DeclineGoogleAsks>()(
  "thread/DeclineGoogleAsks",
  {
    args: { thread: ThreadId, toolCallIds: Schema.Array(Schema.String) },
    success: GoogleAskMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAll,
      (decline) =>
        ({ thread, toolCallIds }) =>
          decline(thread, toolCallIds).pipe(
            Effect.match({
              onSuccess: () => GoogleAskMessage.SucceededDeclineGoogleAsks(),
              onFailure: () => GoogleAskMessage.FailedDeclineGoogleAsks(),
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

const Copy = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" }).children(
    h.rect.attrs({
      x: "5.5",
      y: "5.5",
      width: "8",
      height: "8",
      rx: "1.5",
      stroke: "currentColor",
      "stroke-width": "1.4",
    }),
    h.path.attrs({
      d: "M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5",
      stroke: "currentColor",
      "stroke-width": "1.4",
    }),
  );

const Open = <M>(h: Html.H<M>, href: string, words: string) =>
  h.a
    .class("button", "ask-open")
    .attrs({ href, target: "_blank", rel: "noreferrer" })
    .children(words, External(h));

const GoogleG = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 48 48", "aria-hidden": "true" }).children(
    h.path.attrs({
      fill: "#EA4335",
      d: "M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z",
    }),
    h.path.attrs({
      fill: "#4285F4",
      d: "M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z",
    }),
    h.path.attrs({
      fill: "#FBBC05",
      d: "M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z",
    }),
    h.path.attrs({
      fill: "#34A853",
      d: "M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z",
    }),
  );

export const GoogleAskNoDeps = Html.component({
  name: "GoogleAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallIds: Schema.Array(Schema.String),
    account: Schema.NullOr(Schema.String),
    returnAddress: Schema.String,
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "setup", "signIn"]),
    clientSaved: Schema.Boolean,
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
    SucceededReadGoogleStatus: ($, { clientSaved, accounts }) =>
      $.evolve({
        step: clientSaved ? "signIn" : "setup",
        clientSaved,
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
            DeclineGoogleAsks.make({ thread: $.props.thread, toolCallIds: $.props.toolCallIds }),
          ),
    SucceededDeclineGoogleAsks: ($) => $.evolve({ declining: false }),
    FailedDeclineGoogleAsks: ($) => $.evolve({ declining: false, flag: "failed" }),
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
          AskHead(h, title, named, false),
          h.p
            .class("ask-facts")
            .children(
              "Google doesn't let apps sign up by themselves, so Lumkin needs a client in your own Google Cloud. It's free, and you set it up once. Then any of your Google accounts can sign in.",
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
                  .children(model.copied ? Check(h) : Copy(h)),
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
        AskHead(h, title, heading, clientSaved ? false : GoogleAskMessage.RequestedSetup(), busy),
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
                "Finish signing in on Google's page, in the other tab. If Google shows an error there, check the return address on your client.",
              )
          : h.p
              .class("ask-note")
              .children(
                "Google will say it hasn't verified the app. It's your own client, so choose Advanced, then go on to Lumkin.",
              ),
        AskFlag(h, model.flag === null ? null : flagWords[model.flag]),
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
                  .children(GoogleG(h), "Sign in with Google"),
          ),
      );
  },
});

export const GoogleAsk = GoogleAskNoDeps.pipe(
  Component.provide([
    ReadGoogleStatus.layer,
    SaveGoogleClient.layer,
    CopyAddress.layer,
    DeclineGoogleAsks.layer,
  ]),
);
