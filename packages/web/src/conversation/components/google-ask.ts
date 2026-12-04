import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { Check, External } from "#components/icons.ts";
import { AskFlag, AskHead } from "./ask.ts";

const Reason = Schema.Literals(["gmail", "calendar", "another"]);
const Flag = Schema.Literals(["notClientId", "unfinished", "failed"]);

export const GoogleAskMessage = UiSchema.TaggedEnum({
  UpdatedClientId: { text: Schema.String },
  UpdatedSecret: { text: Schema.String },
  RequestedSave: {},
  RequestedSetup: {},
  RequestedSignIn: {},
  RequestedDecline: {},
});

export const GoogleAskEvents = UiSchema.TaggedEnum({ Connected: { account: Schema.String } });

const flagWords: Readonly<Record<typeof Flag.Type, string>> = {
  notClientId: "That isn't a client ID from Google. It ends in .apps.googleusercontent.com.",
  unfinished: "Google didn't finish signing in. Sign in again, and allow what it asks.",
  failed: "That didn't go through. Check your connection, and try again.",
};

const titles: Readonly<Record<typeof Reason.Type, string>> = {
  gmail: "Connect Google to look in Gmail",
  calendar: "Connect Google to check your calendar",
  another: "Add another Google account",
};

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

const Open = <M>(h: Html.H<M>, href: string, words: string, primary = false) =>
  h.a
    .class("button", primary ? "primary" : "ask-open")
    .attrs({ href, target: "_blank", rel: "noreferrer" })
    .children(words, External(h));

/**
 * Asks the owner to connect a Google account, under the Gmail or Calendar call that needs it, or
 * when they ask to add another. Google lets no app register by itself, so the first time the owner
 * makes Lumkin a client in their own Google Cloud and pastes it here. Then each account signs in
 * on Google's own page, in a new tab, which comes back to Lumkin.
 */
export const GoogleAskNoDeps = Html.component({
  name: "GoogleAsk",
  props: Schema.Struct({
    // Names the card on the page.
    id: Schema.String,
    // The calls waiting on Google, oldest first. None when the owner asked to add an account.
    toolCallIds: Schema.Array(Schema.String),
    reason: Reason,
    // Whether the owner has made Lumkin's client already, so only signing in is left.
    clientSaved: Schema.Boolean,
    // An account whose sign-in lapsed or was taken back, to sign in to again.
    account: Schema.NullOr(Schema.String),
    // Where Google sends the owner back to, which their client has to list.
    returnAddress: Schema.String,
  }),
  model: Schema.Struct({
    step: Schema.Literals(["setup", "signIn"]),
    clientId: Schema.String,
    secret: Schema.String,
    saving: Schema.Boolean,
    // Google's page is open in another tab.
    signingIn: Schema.Boolean,
    declining: Schema.Boolean,
    flag: Schema.NullOr(Flag),
    // The account that signed in, once one has.
    connected: Schema.NullOr(Schema.String),
  }),
  message: GoogleAskMessage,
  events: GoogleAskEvents,
}).make({
  init: ($) =>
    $.set({
      step: $.props.clientSaved ? "signIn" : "setup",
      clientId: "",
      secret: "",
      saving: false,
      signingIn: false,
      declining: false,
      flag: null,
      connected: null,
    }),
  update: {
    UpdatedClientId: ($, { text }) => $.evolve({ clientId: text, flag: null }),
    UpdatedSecret: ($, { text }) => $.evolve({ secret: text, flag: null }),
    RequestedSave: ($) =>
      $.model.clientId.trim().endsWith(".apps.googleusercontent.com")
        ? $.evolve({ step: "signIn", flag: null })
        : $.evolve({ flag: "notClientId" }),
    RequestedSetup: ($) => $.evolve({ step: "setup", signingIn: false, flag: null }),
    RequestedSignIn: ($) => $.evolve({ signingIn: true, flag: null }),
    RequestedDecline: ($) => $.evolve({ declining: true }),
  },
  view: (h, model) => {
    const { reason, account, returnAddress, clientSaved } = h.props;
    const title = `${h.props.id}-title`;
    const busy = model.saving || model.declining;

    const notNow = h.button
      .class("button", "quiet")
      .attr("type", "button")
      .disabled(busy)
      .on("click", GoogleAskMessage.RequestedDecline())
      .children(model.declining ? "Skipping…" : "Not now");

    if (model.connected !== null) {
      return h.div
        .class("ask", "google-ask", "paper")
        .attrs({ "aria-labelledby": title })
        .children(
          AskHead(h, title, titles[reason], false),
          h.div
            .class("ask-actions")
            .children(
              h.span
                .class("connected")
                .attr("role", "status")
                .children(Check(h), `Connected ${model.connected}`),
            ),
        );
    }

    if (model.step === "setup") {
      return h.form
        .class("ask", "google-ask", "paper", model.flag === "notClientId" && "rejected")
        .attrs({ "aria-labelledby": title })
        .on("submit", GoogleAskMessage.RequestedSave())
        .children(
          AskHead(h, title, titles[reason], false),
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
              h.div
                .class("address")
                .children(
                  h.code.children(returnAddress),
                  h.button
                    .class("button", "quiet", "copy")
                    .attrs({ type: "button", "aria-label": "Copy the return address" })
                    .children(Copy(h)),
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
      account !== null
        ? `Sign in to ${account} again`
        : clientSaved
          ? titles[reason]
          : "Sign in to Google";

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
              ? h.a
                  .class("button", "ask-open")
                  .attrs({ href: "#", target: "_blank", rel: "noreferrer" })
                  .children("Open Google again", External(h))
              : Open(h, "#", "Sign in with Google", true),
          ),
      );
  },
});
