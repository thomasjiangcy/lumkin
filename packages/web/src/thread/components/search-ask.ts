import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { External } from "#components/icons.ts";
import { AskFlag, AskHead, declineAll } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const SearchAskMessage = UiSchema.TaggedEnum({
  RequestedFree: {},
  SucceededUseFreeSearch: {},
  FailedUseFreeSearch: {},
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

export class ConnectSearch extends Command.Service<ConnectSearch>()("thread/ConnectSearch", {
  args: { key: Schema.String },
  success: SearchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ key }) =>
        lumkin.connections.connectParallel({ payload: { key: Redacted.make(key.trim()) } }).pipe(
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
        lumkin.connections.useFreeSearch().pipe(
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
    ranOut: Schema.Boolean,
  }),
  model: Schema.Struct({
    keying: Schema.Boolean,
    key: Schema.String,
    allowing: Schema.Boolean,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: SearchAskMessage,
  events: SearchAskEvents,
}).make({
  init: () => ({
    keying: false,
    key: "",
    allowing: false,
    connecting: false,
    declining: false,
    failure: null,
  }),
  update: {
    RequestedFree: ($) =>
      $.model.allowing
        ? $.model
        : $.evolve({ allowing: true, failure: null }).run(UseFreeSearch.make({})),
    SucceededUseFreeSearch: ($) => $.evolve({ allowing: false }).emit(SearchAskEvents.Connected()),
    FailedUseFreeSearch: ($) => $.evolve({ allowing: false, failure: "failed" }),
    RequestedKey: ($) => $.evolve({ keying: true, failure: null }),
    RequestedBack: ($) => $.evolve({ keying: false, failure: null }),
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
  view: (h, { keying, key, allowing, connecting, declining, failure }) => {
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

    if (!keying) {
      return h.div
        .class("ask", "paper", "search-ask")
        .attrs({ "aria-labelledby": title })
        .children(
          h.p
            .class("ask-title")
            .attr("id", title)
            .children(
              h.props.ranOut
                ? "Parallel's free searches ran out for now"
                : "Search the web with Parallel?",
            ),
          h.p
            .class("ask-facts")
            .children(
              h.props.ranOut
                ? "Lumkin can search again later, or now with a Parallel API key."
                : "Lumkin looks things up with Parallel, a search service. It's free up to a limit, with nothing to sign up for. What Lumkin searches for goes to Parallel.",
            ),
          flag,
          h.div.class("ask-actions").children(
            notNow(h, busy, declining),
            h.props.ranOut
              ? h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .disabled(busy)
                  .on("click", SearchAskMessage.RequestedKey())
                  .children("Use an API key")
              : h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .disabled(busy)
                  .on("click", SearchAskMessage.RequestedFree())
                  .children(allowing ? "Starting…" : "Search with Parallel"),
          ),
          !h.props.ranOut &&
            h.p
              .class("ask-note", "search-more")
              .children(
                "Have a Parallel account? ",
                toKey("Use an API key"),
                " for higher limits.",
              ),
        );
    }

    const placeholder = "Paste your Parallel API key";

    return h.form
      .class("ask", "paper", "search-ask", failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", SearchAskMessage.RequestedConnect())
      .children(
        AskHead(h, title, "Use a Parallel API key", SearchAskMessage.RequestedBack(), busy),
        h.p
          .class("ask-facts")
          .children(
            "Searches with a key go on your Parallel account. Adding a card there keeps about 5,000 searches a month free, then it's about $1 per 1,000.",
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
  Component.provide([ConnectSearch.layer, UseFreeSearch.layer, DeclineAsks.layer]),
);
