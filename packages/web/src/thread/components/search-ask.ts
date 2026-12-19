import { Command, Component, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { ParallelStatus } from "@lumkin/api/connections/parallel.ts";
import { External } from "#components/icons.ts";
import { ParallelMark } from "#components/logos.ts";
import { AskFlag, AskHead, declineAll, Loading, Unread } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const SearchAskMessage = UiSchema.TaggedEnum({
  SucceededReadParallelStatus: ParallelStatus.fields,
  FailedReadParallelStatus: {},
  RequestedRead: {},
  RequestedFree: {},
  SucceededUseFreeSearch: {},
  FailedUseFreeSearch: {},
  RequestedSignIn: {},
  RequestedKey: {},
  RequestedBack: {},
  UpdatedKey: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectSearch: {},
  FailedConnectSearch: { failure: Failure },
  RequestedDecline: {},
  SucceededDeclineAsks: {},
  FailedDeclineAsks: {},
});

export const SearchAskEvents = UiSchema.TaggedEnum({ Connected: {} });

export class ReadParallelStatus extends Command.Service<ReadParallelStatus>()(
  "thread/ReadParallelStatus",
  { args: {}, success: SearchAskMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.parallel.status().pipe(
          Effect.match({
            onSuccess: (status) => SearchAskMessage.SucceededReadParallelStatus(status),
            onFailure: () => SearchAskMessage.FailedReadParallelStatus(),
          }),
        );
    }),
  );
}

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

export class UseFreeSearch extends Command.Service<UseFreeSearch>()("thread/UseFreeSearch", {
  args: {},
  success: SearchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.parallel.useFree().pipe(
          Effect.match({
            onSuccess: () => SearchAskMessage.SucceededUseFreeSearch(),
            onFailure: () => SearchAskMessage.FailedUseFreeSearch(),
          }),
        );
    }),
  );
}

export class DeclineAsks extends Command.Service<DeclineAsks>()("thread/DeclineAsks", {
  args: { thread: ThreadId, toolCallIds: Schema.Array(Schema.String) },
  success: SearchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAll,
      (decline) =>
        ({ thread, toolCallIds }) =>
          decline(thread, toolCallIds).pipe(
            Effect.match({
              onSuccess: () => SearchAskMessage.SucceededDeclineAsks(),
              onFailure: () => SearchAskMessage.FailedDeclineAsks(),
            }),
          ),
    ),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Parallel didn't accept that key. Copy it again from Parallel, and paste it here.",
  unavailable: "Parallel didn't answer. Try again in a moment.",
  failed: "That didn't go through. Check your connection, and try again.",
};

const signInAddress = "/connections/parallel/start";

const notNow = (h: Html.H<typeof SearchAskMessage.Type>, busy: boolean, declining: boolean) =>
  h.button
    .class("button", "quiet")
    .attr("type", "button")
    .disabled(busy)
    .on("click", SearchAskMessage.RequestedDecline())
    .children(declining ? "Skipping…" : "Not now");

export const SearchAskNoDeps = Html.component({
  name: "SearchAsk",
  props: Schema.Struct({
    id: Schema.String,
    thread: ThreadId,
    toolCallIds: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    step: Schema.Literals(["loading", "unread", "retrying", "offer", "key"]),
    ranOut: Schema.Boolean,
    signingIn: Schema.Boolean,
    key: Schema.String,
    allowing: Schema.Boolean,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: SearchAskMessage,
  events: SearchAskEvents,
}).make({
  init: ($) =>
    $.set({
      step: "loading",
      ranOut: false,
      signingIn: false,
      key: "",
      allowing: false,
      connecting: false,
      declining: false,
      failure: null,
    }).run(ReadParallelStatus.make({})),
  update: {
    SucceededReadParallelStatus: ($, { ranOut }) => $.evolve({ step: "offer", ranOut }),
    FailedReadParallelStatus: ($) => $.evolve({ step: "unread" }),
    RequestedRead: ($) => $.evolve({ step: "retrying" }).run(ReadParallelStatus.make({})),
    RequestedFree: ($) =>
      $.model.allowing
        ? $.model
        : $.evolve({ allowing: true, failure: null }).run(UseFreeSearch.make({})),
    SucceededUseFreeSearch: ($) => $.evolve({ allowing: false }).emit(SearchAskEvents.Connected()),
    FailedUseFreeSearch: ($) => $.evolve({ allowing: false, failure: "failed" }),
    RequestedSignIn: ($) => $.evolve({ signingIn: true, failure: null }),
    RequestedKey: ($) => $.evolve({ step: "key", failure: null }),
    RequestedBack: ($) => $.evolve({ step: "offer", failure: null }),
    UpdatedKey: ($, { text }) => $.evolve({ key: text, failure: null }),
    RequestedConnect: ($) =>
      $.model.connecting || $.model.key.trim() === ""
        ? $.model
        : $.evolve({ connecting: true, failure: null }).run(
            ConnectSearch.make({ key: $.model.key }),
          ),
    SucceededConnectSearch: ($) =>
      $.evolve({ key: "", connecting: false }).emit(SearchAskEvents.Connected()),
    FailedConnectSearch: ($, { failure }) => $.evolve({ connecting: false, failure }),
    RequestedDecline: ($) =>
      $.model.declining
        ? $.model
        : $.evolve({ declining: true, failure: null }).run(
            DeclineAsks.make({ thread: $.props.thread, toolCallIds: $.props.toolCallIds }),
          ),
    SucceededDeclineAsks: ($) => $.evolve({ declining: false }),
    FailedDeclineAsks: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { step, ranOut, signingIn, key, allowing, connecting, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const busy = allowing || connecting || declining;
    const flag = AskFlag(h, failure === null ? null : failureWords[failure]);
    const toKey = (words: string) =>
      h.button
        .class("inline")
        .attr("type", "button")
        .disabled(busy)
        .on("click", SearchAskMessage.RequestedKey())
        .children(words);
    const signIn = (
      classes: ReadonlyArray<string>,
      ...words: View.Children<typeof SearchAskMessage.Type, never>
    ) =>
      h.a
        .class(...classes)
        .attrs({ href: signInAddress, target: "_blank", rel: "noreferrer" })
        .on("click", SearchAskMessage.RequestedSignIn())
        .children(...words);

    if (step === "loading") {
      return Loading(h);
    }
    if (step === "unread" || step === "retrying") {
      return Unread(h, {
        id: title,
        mark: ParallelMark(h),
        title: "Search the web",
        retrying: step === "retrying",
        retry: SearchAskMessage.RequestedRead(),
        notNow: notNow(h, busy, declining),
      });
    }
    if (step === "offer") {
      return h.div
        .class("ask", "paper", "search-ask")
        .attrs({ "aria-labelledby": title })
        .children(
          AskHead(
            h,
            {
              id: title,
              mark: ParallelMark(h),
              title: ranOut
                ? "Parallel's free searches ran out for now"
                : "Search the web with Parallel?",
            },
            h.p
              .class("ask-facts")
              .children(
                ranOut
                  ? "Lumkin can search again later, or now if you sign in to Parallel. Searches then go on your Parallel account."
                  : "Lumkin looks things up with Parallel, a search service. It's free up to a limit, with nothing to sign up for. What Lumkin searches for goes to Parallel.",
              ),
            signingIn &&
              h.p
                .class("ask-note")
                .children("Finish signing in on Parallel's page, in the other tab."),
            flag,
          ),
          h.div.class("ask-actions").children(
            notNow(h, busy, declining),
            signingIn
              ? signIn(["button", "ask-open"], "Open Parallel again", External(h))
              : ranOut
                ? signIn(["button", "primary"], "Sign in to Parallel")
                : h.button
                    .class("button", "primary")
                    .attr("type", "button")
                    .disabled(busy)
                    .on("click", SearchAskMessage.RequestedFree())
                    .children(allowing ? "Starting…" : "Search with Parallel"),
          ),
          !signingIn &&
            h.p
              .class("ask-note", "search-more")
              .children(
                ...(ranOut
                  ? ["Or ", toKey("use an API key"), " instead."]
                  : [
                      "Have a Parallel account? ",
                      signIn(["inline"], "Sign in"),
                      " or ",
                      toKey("use an API key"),
                      " for higher limits.",
                    ]),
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
          h.p
            .class("ask-facts")
            .children(
              "Searches with a key go on your Parallel account. Adding a card there keeps about 5,000 searches a month free, then it's about $1 per 1,000.",
            ),
        ),
        h.a
          .class("button", "ask-open")
          .attrs({ href: "https://platform.parallel.ai", target: "_blank", rel: "noreferrer" })
          .children("Get a key from Parallel", External(h)),
        h.input
          .class("ask-key")
          .attrs({
            type: "password",
            placeholder,
            "aria-label": placeholder,
            autocomplete: "off",
            spellcheck: "false",
          })
          .value(key)
          .disabled(busy)
          .on("input", ({ value }) => SearchAskMessage.UpdatedKey({ text: value })),
        flag,
        h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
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
  Component.provide([
    ReadParallelStatus.layer,
    ConnectSearch.layer,
    UseFreeSearch.layer,
    DeclineAsks.layer,
  ]),
);
