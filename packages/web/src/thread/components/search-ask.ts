import { Command, Component, UiSchema, type View } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { ParallelStatus } from "@lumkin/api/connections/parallel.ts";
import { External } from "#components/icons.ts";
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

const parallelPaths = [
  "M214.682 117.391H170.297C170.415 118.089 170.512 118.798 170.609 119.507H100.002C99.8728 120.442 99.7433 121.387 99.6355 122.322H54.9801C54.7643 123.719 54.5702 125.126 54.4192 126.555H99.2256C99.1501 127.49 99.0961 128.436 99.0422 129.37H171.569C171.602 130.069 171.634 130.778 171.656 131.487H216.408V129.231C216.117 125.191 215.545 121.237 214.682 117.391Z",
  "M171.569 140.642H99.0422C99.0854 141.587 99.1501 142.522 99.2256 143.457H54.4192C54.5702 144.875 54.7536 146.283 54.9801 147.69H99.6355C99.7433 148.636 99.862 149.57 100.002 150.505H170.609C170.512 151.214 170.405 151.913 170.297 152.622H214.682C215.545 148.775 216.117 144.821 216.408 140.782V138.525H171.656C171.634 139.235 171.602 139.933 171.569 140.642Z",
  "M168.377 161.785H102.214C102.451 162.73 102.71 163.665 102.969 164.6H59.586C60.1469 166.028 60.7509 167.436 61.3873 168.833H104.252C104.565 169.778 104.878 170.713 105.212 171.648H165.357C165.098 172.357 164.839 173.055 164.569 173.764H206.711C209.16 169.305 211.188 164.589 212.763 159.668H168.873C168.711 160.377 168.539 161.075 168.366 161.785H168.377Z",
  "M160.6 182.929H110.001C110.465 183.875 110.95 184.82 111.446 185.744H71.9254C73.1011 187.195 74.3199 188.602 75.5819 189.977H113.798C114.359 190.923 114.93 191.868 115.513 192.792H155.099C154.656 193.501 154.203 194.21 153.74 194.909H190.057C194.685 190.708 198.816 185.97 202.375 180.812H161.614C161.279 181.522 160.956 182.231 160.611 182.929H160.6Z",
  "M146.966 204.063H123.635C124.422 205.019 125.221 205.954 126.04 206.878H97.8126C108.966 212.658 121.629 215.967 135.058 216C135.144 216 135.22 216 135.295 216C135.371 216 135.457 216 135.532 216C152.424 215.946 168.107 210.767 181.083 201.936H148.649C148.088 202.645 147.527 203.354 146.955 204.052L146.966 204.063Z",
  "M123.635 65.9475H146.966C147.538 66.6458 148.099 67.3549 148.66 68.0641H181.094C168.107 59.2324 152.435 54.0537 135.543 54C135.457 54 135.382 54 135.306 54C135.231 54 135.144 54 135.069 54C121.629 54.043 108.977 57.3414 97.8236 63.1218H126.051C125.232 64.0458 124.433 64.9912 123.646 65.9367L123.635 65.9475Z",
  "M110.001 87.093H160.6C160.945 87.7913 161.28 88.5005 161.603 89.2096H202.365C198.805 84.0524 194.674 79.3142 190.047 75.1133H153.729C154.193 75.8116 154.646 76.5208 155.088 77.2299H115.502C114.92 78.1646 114.348 79.0994 113.787 80.0448H75.5714C74.2986 81.4093 73.0797 82.8168 71.9148 84.278H111.436C110.94 85.2128 110.465 86.1475 109.991 87.093H110.001Z",
  "M102.224 108.226H168.388C168.56 108.924 168.733 109.633 168.895 110.342H212.784C211.209 105.422 209.181 100.705 206.733 96.2461H164.591C164.86 96.9445 165.119 97.6536 165.378 98.3627H105.234C104.899 99.2974 104.576 100.232 104.274 101.178H61.4088C60.7724 102.564 60.1683 103.971 59.6075 105.411H102.99C102.731 106.346 102.472 107.28 102.235 108.226H102.224Z",
];

const ParallelMark = <M>(h: Html.H<M>) =>
  h.span
    .class("parallel-mark")
    .children(
      h.svg
        .attrs({ viewBox: "54 54 162.4 162", "aria-hidden": "true" })
        .children(...parallelPaths.map((d) => h.path.attrs({ d, fill: "currentColor" }))),
    );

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
          h.p
            .class("ask-title")
            .attr("id", title)
            .children(
              ranOut ? "Parallel's free searches ran out for now" : "Search the web with Parallel?",
            ),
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
          h.div.class("ask-actions").children(
            notNow(h, busy, declining),
            signingIn
              ? signIn(["button", "ask-open"], "Open Parallel again", External(h))
              : ranOut
                ? signIn(["button", "parallel-sign-in"], ParallelMark(h), "Sign in to Parallel")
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
  Component.provide([
    ReadParallelStatus.layer,
    ConnectSearch.layer,
    UseFreeSearch.layer,
    DeclineAsks.layer,
  ]),
);
