import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { External } from "#components/icons.ts";

const Failure = Schema.Literals(["refused", "unavailable", "failed"]);

export const SearchAskMessage = UiSchema.TaggedEnum({
  UpdatedKey: { text: Schema.String },
  RequestedConnect: {},
  SucceededConnectSearch: {},
  FailedConnectSearch: { failure: Failure },
  RequestedDecline: {},
  SucceededDeclineAsks: {},
  FailedDeclineAsks: {},
});

export const SearchAskEvents = UiSchema.TaggedEnum({ Connected: {} });

/** Gives Lumkin the owner's Parallel key, which it checks with Parallel before keeping it. */
export class ConnectSearch extends Command.Service<ConnectSearch>()("conversation/ConnectSearch", {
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

/** Goes on without what the calls asked for. One answered already counts. */
export class DeclineAsks extends Command.Service<DeclineAsks>()("conversation/DeclineAsks", {
  args: { toolCallIds: Schema.Array(Schema.String) },
  success: SearchAskMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ toolCallIds }) =>
        Effect.forEach(toolCallIds, (toolCallId) =>
          lumkin.threads
            .decline({ params: { id: "main", toolCallId } })
            .pipe(Effect.catchTag("NotFound", () => Effect.void)),
        ).pipe(
          Effect.match({
            onSuccess: () => SearchAskMessage.SucceededDeclineAsks(),
            onFailure: () => SearchAskMessage.FailedDeclineAsks(),
          }),
        );
    }),
  );
}

const failureWords: Readonly<Record<typeof Failure.Type, string>> = {
  refused: "Parallel didn't accept that key. Copy it again from Parallel, and paste it here.",
  unavailable: "Parallel didn't answer. Try again in a moment.",
  failed: "That didn't go through. Check your connection, and try again.",
};

/**
 * Under the search that needs it, asks for a Parallel key, saying what Parallel costs. Not now goes
 * on without searching. What's typed goes to the server, never to the model. It says it's connected
 * once Parallel has taken the key, and the page puts a line in its place.
 */
export const SearchAskNoDeps = Html.component({
  name: "SearchAsk",
  props: Schema.Struct({
    // Names the card on the page.
    id: Schema.String,
    // The searches waiting for a key, oldest first.
    toolCallIds: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    key: Schema.String,
    connecting: Schema.Boolean,
    declining: Schema.Boolean,
    failure: Schema.NullOr(Failure),
  }),
  message: SearchAskMessage,
  events: SearchAskEvents,
}).make({
  init: () => ({ key: "", connecting: false, declining: false, failure: null }),
  update: {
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
            DeclineAsks.make({ toolCallIds: $.props.toolCallIds }),
          ),
    // The thread stops asking once it hears, and the card goes.
    SucceededDeclineAsks: ($) => $.evolve({ declining: false }),
    // Said in the card, where Not now was pressed.
    FailedDeclineAsks: ($) => $.evolve({ declining: false, failure: "failed" }),
  },
  view: (h, { key, connecting, declining, failure }) => {
    const title = `${h.props.id}-title`;
    const placeholder = "Paste your Parallel API key";
    const busy = connecting || declining;

    return h.form
      .class("ask", "paper", failure === "refused" && "rejected")
      .attrs({ "aria-labelledby": title })
      .on("submit", SearchAskMessage.RequestedConnect())
      .children(
        h.p.class("ask-title").attr("id", title).children("Connect web search to look this up"),
        h.p
          .class("ask-facts")
          .children(
            "Lumkin searches with Parallel. Free to start, no card needed. Later, adding a card keeps about 5,000 searches a month free.",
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
        failure !== null &&
          h.p.class("ask-flag").attr("role", "alert").children(failureWords[failure]),
        h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
        h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(busy)
            .on("click", SearchAskMessage.RequestedDecline())
            .children(declining ? "Skipping…" : "Not now"),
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
  Component.provide([ConnectSearch.layer, DeclineAsks.layer]),
);
