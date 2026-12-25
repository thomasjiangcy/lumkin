import { ArrowUpRight, Globe } from "lucide";
import { Command, Component, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { Icon } from "#components/icons.ts";
import { ParallelMark } from "#components/logos.ts";
import { AskFlag, AskHead, declineAsk, KeyFields } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const SearchAskMessage = UiSchema.TaggedEnum({
  RequestedSetUp: {},
  RequestedOffer: {},
  RequestedSignIn: {},
  RequestedKey: {},
  RequestedBack: {},
  UpdatedKey: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectSearch: {},
  FailedConnectSearch: { failure: Failure },
  RequestedDecline: {},
  SucceededDeclineAsk: {},
  FailedDeclineAsk: {},
});

export class ConnectSearch extends Command.Service<ConnectSearch>()("thread/ConnectSearch", {
  args: { key: Schema.String },
  success: SearchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ key }) =>
        lumkin.parallel.connect({ payload: { key: Redacted.make(key.trim()) } }).pipe(
          Effect.match({
            onSuccess: () => SearchAskMessage.SucceededConnectSearch(),
            onFailure: (error) =>
              SearchAskMessage.FailedConnectSearch({
                failure:
                  error._tag === "BadRequest"
                    ? "refused"
                    : error._tag === "ServiceUnavailable"
                      ? "unavailable"
                      : "failed",
              }),
          }),
        );
    }),
  );
}

export class DeclineAsk extends Command.Service<DeclineAsk>()("thread/DeclineAsk", {
  args: { thread: ThreadId, toolCallId: Schema.String },
  success: SearchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => SearchAskMessage.SucceededDeclineAsk(),
              onFailure: () => SearchAskMessage.FailedDeclineAsk(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Parallel didn't accept that key. Copy it again from Parallel, and paste it here.",
  unavailable: "Parallel didn't answer. Try again in a moment.",
  failed: words.cardsFailed,
};

const accountWords = "About 5,000 searches a month are free, with a payment card on your account.";

const signInAddress = "/connections/parallel/start";

const notNow = (h: Html.H<typeof SearchAskMessage.Type>, busy: boolean, declining: boolean) =>
  h.button
    .class("button", "quiet")
    .attr("type", "button")
    .disabled(busy)
    .on("click", SearchAskMessage.RequestedDecline())
    .children(declining ? words.buttonsSkipping : words.buttonsNotNow);

export const SearchAskNoDeps = Html.component({
  name: "SearchAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallId: Schema.String,
  }),
  model: Schema.Struct({
    step: Schema.Literals(["offer", "sign-in", "key"]),
    signingIn: Schema.Boolean,
    key: Schema.String,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: SearchAskMessage,
}).make({
  init: ($) =>
    $.set({
      step: "offer",
      signingIn: false,
      key: "",
      connecting: false,
      declining: false,
      failure: null,
    }),
  update: {
    RequestedSetUp: ($) => $.evolve({ step: "sign-in", failure: null }),
    RequestedOffer: ($) => $.evolve({ step: "offer", signingIn: false, failure: null }),
    RequestedSignIn: ($) => $.evolve({ signingIn: true, failure: null }),
    RequestedKey: ($) => $.evolve({ step: "key", failure: null }),
    RequestedBack: ($) => $.evolve({ step: "sign-in", failure: null }),
    UpdatedKey: ($, { text }) => $.evolve({ key: text, failure: null }),
    RequestedConnect: ($) =>
      $.model.connecting || $.model.key.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectSearch.make({ key: $.model.key }),
          ),
    SucceededConnectSearch: ($) => $.evolve({ key: "", connecting: false }),
    FailedConnectSearch: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsk.make({ thread: $.props.thread, toolCallId: $.props.toolCallId }),
          ),
    SucceededDeclineAsk: ($) => $.evolve({ declining: false }),
    FailedDeclineAsk: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { step, signingIn, key, connecting, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = connecting || declining;
    const flag = failure === null ? null : failureWords[failure];
    const signIn = (
      classes: ReadonlyArray<string>,
      ...words: View.Children<typeof SearchAskMessage.Type, never>
    ) =>
      h.a
        .class(...classes)
        .attrs({ href: signInAddress, target: "_blank", rel: "noreferrer" })
        .on("click", SearchAskMessage.RequestedSignIn())
        .children(...words);

    if (step === "offer") {
      return h.div
        .class("ask", "paper", "search-ask")
        .attrs({ "aria-labelledby": title })
        .children(
          AskHead(
            h,
            { id: title, mark: Icon(h, Globe), title: "Get more web searches" },
            h.p.class("ask-facts").children("Lumkin can search more with an account of your own."),
            AskFlag(h, flag),
          ),
          h.div
            .class("ask-actions")
            .children(
              notNow(h, busy, declining),
              h.button
                .class("button", "primary")
                .attr("type", "button")
                .disabled(busy)
                .on("click", SearchAskMessage.RequestedSetUp())
                .children("Set it up"),
            ),
        );
    }
    if (step === "sign-in") {
      return h.div
        .class("ask", "paper", "search-ask")
        .attrs({ "aria-labelledby": title })
        .children(
          AskHead(
            h,
            {
              id: title,
              mark: ParallelMark(h),
              title: "Sign in to Parallel",
              back: SearchAskMessage.RequestedOffer(),
              disabled: busy,
            },
            h.p.class("ask-facts").children(accountWords),
            signingIn && h.p.class("ask-note").children("Finish signing in on Parallel's page."),
            AskFlag(h, flag),
          ),
          h.div
            .class("ask-actions")
            .children(
              notNow(h, busy, declining),
              signingIn
                ? signIn(
                    ["button", "ask-open"],
                    "Open Parallel again",
                    Icon(h, ArrowUpRight).class("external"),
                  )
                : signIn(["button", "primary"], "Sign in"),
            ),
          !signingIn &&
            h.p
              .class("ask-note", "search-more")
              .children(
                "Or ",
                h.button
                  .class("inline")
                  .attr("type", "button")
                  .disabled(busy)
                  .on("click", SearchAskMessage.RequestedKey())
                  .children("use an API key"),
                " instead.",
              ),
        );
    }

    const placeholder = "Paste your Parallel API key";

    return h.form
      .class("ask", "paper", "search-ask", failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", SearchAskMessage.RequestedConnect())
      .children(
        AskHead(
          h,
          {
            id: title,
            mark: ParallelMark(h),
            title: "Use a Parallel API key",
            back: SearchAskMessage.RequestedBack(),
            disabled: busy,
          },
          h.p.class("ask-facts").children(accountWords),
        ),
        h.a
          .class("button", "ask-open")
          .attrs({ href: "https://platform.parallel.ai", target: "_blank", rel: "noreferrer" })
          .children("Get a key from Parallel", Icon(h, ArrowUpRight).class("external")),
        KeyFields(h, {
          fields: [
            {
              name: placeholder,
              value: key,
              update: (text) => SearchAskMessage.UpdatedKey({ text }),
            },
          ],
          disabled: busy,
          flag,
        }),
        h.div.class("ask-actions").children(
          notNow(h, busy, declining),
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(busy || key.trim() === "")
            .children(connecting ? "Connecting…" : "Connect"),
        ),
      );
  },
});

export const SearchAsk = SearchAskNoDeps.pipe(
  Component.provide([ConnectSearch.layer, DeclineAsk.layer]),
);
