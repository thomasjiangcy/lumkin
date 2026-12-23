import { ArrowUpRight, ChevronRight } from "lucide";
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { ClaudeStatus } from "@lumkin/api/connections/claude-plan.ts";
import { Icon } from "#components/icons.ts";
import { Logo } from "#components/logos.ts";
import { Provider, providerNames } from "#domain/providers.ts";
import { AskFlag, AskHead, Connected, declineAsk } from "./ask.ts";
import { ThreadId } from "#queries/read-thread.ts";
import {
  checking,
  type Claude,
  ClaudeAsk,
  type ClaudeAskMessages,
  ClaudeState,
} from "./claude-plan.ts";

export const ModelCardMessage = UiSchema.TaggedEnum({
  PickedProvider: { provider: Provider },
  RequestedProviders: {},
  RequestedSignIn: {},
  GotSignInLink: { url: Schema.String },
  FailedSignInLink: {},
  UpdatedSignInAnswer: { text: Schema.String },
  RequestedFinishSignIn: {},
  SignedIn: {},
  FailedSignIn: {},
  RequestedCancelSignIn: {},
  RequestedKey: {},
  UpdatedKey: { text: Schema.String },
  RequestedConnectKey: {},
  ConnectedKey: {},
  FailedKey: {},
  RequestedCancelKey: {},
  RequestedCheckClaude: {},
  CheckedClaude: { signedIn: Schema.Boolean, plan: Schema.NullOr(Schema.String) },
  FailedCheckClaude: {},
  FoundNoClaude: {},
  CancelledClaudeDownload: {},
  DownloadingClaude: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  WaitedForClaudeDownload: {},
  FailedClaudeDownload: {},
  RequestedClaudeDownload: {},
  RequestedClaudeSignIn: {},
  ClosedClaudeSignIn: { code: Schema.Int },
  RequestedCancelClaudeSignIn: {},
  RequestedUseClaude: {},
  UsedClaude: {},
  FailedUseClaude: {},
  RequestedDecline: {},
  SucceededDeclineAsk: {},
  FailedDeclineAsk: {},
  Left: {},
});

export const ModelCardEvents = UiSchema.TaggedEnum({ Connected: {}, Left: {} });

type H = Html.H<typeof ModelCardMessage.Type>;

const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

const Steps = Schema.Struct({
  url: Schema.NullOr(Schema.String),
  answer: Schema.String,
  finishing: Schema.Boolean,
  failed: Schema.Boolean,
});

const Keying = Schema.Struct({
  key: Schema.String,
  connecting: Schema.Boolean,
  failed: Schema.Boolean,
});

type SigningIn = typeof Steps.Type;
type Keying = typeof Keying.Type;

export class DeclineModelAsk extends Command.Service<DeclineModelAsk>()("thread/DeclineModelAsk", {
  args: { thread: ThreadId, toolCallId: Schema.String },
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      declineAsk,
      (decline) =>
        ({ thread, toolCallId }) =>
          decline(thread, toolCallId).pipe(
            Effect.match({
              onSuccess: () => ModelCardMessage.SucceededDeclineAsk(),
              onFailure: () => ModelCardMessage.FailedDeclineAsk(),
            }),
          ),
    ),
  );
}

export class StartSignIn extends Command.Service<StartSignIn>()("thread/StartSignIn", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.chatGpt.signIn().pipe(
          Effect.match({
            onSuccess: ({ url }) => ModelCardMessage.GotSignInLink({ url }),
            onFailure: () => ModelCardMessage.FailedSignInLink(),
          }),
        );
    }),
  );
}

export class FinishSignIn extends Command.Service<FinishSignIn>()("thread/FinishSignIn", {
  args: { address: Schema.String },
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ address }) =>
        lumkin.chatGpt.finish({ payload: { address: Redacted.make(address) } }).pipe(
          Effect.match({
            onSuccess: () => ModelCardMessage.SignedIn(),
            onFailure: () => ModelCardMessage.FailedSignIn(),
          }),
        );
    }),
  );
}

export class ConnectKey extends Command.Service<ConnectKey>()("thread/ConnectKey", {
  args: { provider: Provider, key: Schema.String },
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ provider, key }) => {
        const payload = { key: Redacted.make(key.trim()) };

        return (
          provider === "openai"
            ? lumkin.openAiApi.connect({ payload })
            : lumkin.anthropicApi.connect({ payload })
        ).pipe(
          Effect.match({
            onSuccess: () => ModelCardMessage.ConnectedKey(),
            onFailure: () => ModelCardMessage.FailedKey(),
          }),
        );
      };
    }),
  );
}

const heardOf = (status: typeof ClaudeStatus.Type) => {
  switch (status._tag) {
    case "Absent":
      return ModelCardMessage.FoundNoClaude();
    case "Ready":
      return ModelCardMessage.CheckedClaude({
        signedIn: status.signedIn,
        plan: status.plan,
      });
    case "Downloading":
      return ModelCardMessage.DownloadingClaude({
        received: status.received,
        total: status.total,
      });
    case "DownloadFailed":
      return ModelCardMessage.FailedClaudeDownload();
  }
};

export class CheckClaude extends Command.Service<CheckClaude>()("thread/CheckClaude", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.claudePlan.status().pipe(
          Effect.match({
            onSuccess: heardOf,
            onFailure: () => ModelCardMessage.FailedCheckClaude(),
          }),
        );
    }),
  );
}

export class DownloadClaude extends Command.Service<DownloadClaude>()("thread/DownloadClaude", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.claudePlan.startDownload().pipe(
          Effect.match({
            onSuccess: heardOf,
            onFailure: () => ModelCardMessage.FailedClaudeDownload(),
          }),
        );
    }),
  );
}

export class CancelClaudeDownload extends Command.Service<CancelClaudeDownload>()(
  "thread/CancelClaudeDownload",
  { success: ModelCardMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.claudePlan
          .cancelDownload()
          .pipe(Effect.ignore, Effect.as(ModelCardMessage.CancelledClaudeDownload()));
    }),
  );
}

export const WaitForClaudeDownload = Command.make("WaitForClaudeDownload", {}, () =>
  Effect.as(Effect.sleep(2000), ModelCardMessage.WaitedForClaudeDownload()),
);

export class UseClaude extends Command.Service<UseClaude>()("thread/UseClaude", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.claudePlan.connect({ payload: {} }).pipe(
          Effect.match({
            onSuccess: () => ModelCardMessage.UsedClaude(),
            onFailure: () => ModelCardMessage.FailedUseClaude(),
          }),
        );
    }),
  );
}

export const CardLeaves = Mount.make(
  "CardLeaves",
  { args: { going: Schema.Boolean } },
  (card: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const column = card.parentElement;
      const hello = column?.querySelector<HTMLElement>(":scope > .hello") ?? null;
      let at = card.getBoundingClientRect();
      let before = hello?.getBoundingClientRect().top ?? 0;

      yield* Stream.runForEach(
        Stream.takeUntil(changes, ({ going }) => going),
        ({ going }) =>
          Effect.sync(() => {
            if (!going) {
              at = card.getBoundingClientRect();
              before = hello?.getBoundingClientRect().top ?? 0;
            }
          }),
      );

      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const settle = "cubic-bezier(0.45, 0, 0.2, 1)";
      const moves = still ? 1 : 620;
      let by = 0;

      if (column !== null && hello !== null) {
        const inside = column.getBoundingClientRect();
        column.style.position = "relative";
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => column.style.removeProperty("position")),
        );
        Object.assign(card.style, {
          position: "absolute",
          top: `${at.top - inside.top}px`,
          left: `${at.left - inside.left}px`,
          width: `${at.width}px`,
          boxSizing: "border-box",
          margin: "0",
          animation: "none",
        });
        by = before - hello.getBoundingClientRect().top;
        if (!still) {
          hello.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
            duration: moves,
            easing: settle,
          });
        }
      }

      card.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: still ? 1 : 340,
        easing: ease,
        fill: "forwards",
      });
      if (!still) {
        card.animate(
          [{ transform: "none" }, { transform: `translateY(${-by * 0.35}px) scale(0.98)` }],
          { duration: moves, easing: settle, fill: "forwards" },
        );
      }
      yield* Effect.sleep(moves);
    }),
);

const signInWords = {
  open: "Sign in to ChatGPT",
  answer: "You'll end up on a page that won't load. Copy its address, and paste it here.",
  placeholder: "http://127.0.0.1:1455/auth/callback?…",
};

const onClaude: ClaudeAskMessages<typeof ModelCardMessage.Type> = {
  checkAgain: ModelCardMessage.RequestedCheckClaude(),
  download: ModelCardMessage.RequestedClaudeDownload(),
  signIn: ModelCardMessage.RequestedClaudeSignIn(),
  closedSignIn: (code) => ModelCardMessage.ClosedClaudeSignIn({ code }),
  cancelSignIn: ModelCardMessage.RequestedCancelClaudeSignIn(),
  use: ModelCardMessage.RequestedUseClaude(),
  back: ModelCardMessage.RequestedProviders(),
  useKey: ModelCardMessage.RequestedKey(),
};

const ModelAsk = (
  h: H,
  provider: Provider | null,
  steps: SigningIn | null,
  keying: Keying | null,
  claude: Claude | null,
  flag: string | null,
  done: boolean,
  declining: boolean | null,
) => {
  const title = "model-ask-title";

  if (provider === null) {
    return h.form
      .key("model-ask")
      .class("ask", "paper", "model-card")
      .attrs({ "aria-labelledby": title })
      .children(
        h.div
          .key("providers")
          .class("step")
          .children(
            h.p.class("ask-title").attr("id", title).children("Which provider should Lumkin use?"),
            declining !== null &&
              h.p
                .class("ask-facts")
                .children(
                  "Once it's connected, Lumkin thinks with it in every thread. Each thread's next reply reads it without the cache, which uses more of your plan or costs more.",
                ),
            h.div
              .class("providers")
              .children(
                ProviderChoice(h, "openai", "ChatGPT plan or API key"),
                ProviderChoice(h, "anthropic", "Claude plan or API key"),
              ),
            AskFlag(h, flag),
            declining !== null &&
              h.div.class("ask-actions").children(
                h.button
                  .class("button", "quiet")
                  .attr("type", "button")
                  .disabled(declining)
                  .on("click", ModelCardMessage.RequestedDecline())
                  .children(declining ? "Skipping…" : "Not now"),
              ),
          ),
      );
  }

  if (keying !== null) {
    return KeyAsk(h, title, provider, keying, done);
  }

  if (provider === "anthropic" && claude !== null) {
    return ClaudeAsk(h, title, claude, flag, done, onClaude);
  }

  return h.form
    .key("model-ask")
    .class("ask", "paper", "model-card", steps?.failed && "rejected")
    .attrs({ "aria-labelledby": title })
    .on(
      "submit",
      steps === null
        ? ModelCardMessage.RequestedSignIn()
        : ModelCardMessage.RequestedFinishSignIn(),
    )
    .children(
      h.div
        .key("openai")
        .class("step")
        .children(
          AskHead(
            h,
            {
              id: title,
              mark: Logo(h, "openai"),
              title: "Sign in with a plan you already have",
              back: steps === null && ModelCardMessage.RequestedProviders(),
            },
            AskFlag(h, flag),
          ),
          steps === null
            ? h.div
                .class("ask-row")
                .children(
                  h.div.class("plan").children(h.span.class("plan-name").children("ChatGPT")),
                  h.button.class("button", "primary").attr("type", "submit").children("Sign in"),
                )
            : SignInSteps(h, steps, done),
          steps === null &&
            h.button
              .class("ask-other", "reach")
              .attr("type", "button")
              .on("click", ModelCardMessage.RequestedKey())
              .children("Or use an OpenAI API key"),
        ),
    );
};

const ProviderChoice = (h: H, provider: Provider, ways: string) =>
  h.button
    .class("provider")
    .attr("type", "button")
    .on("click", ModelCardMessage.PickedProvider({ provider }))
    .children(
      Logo(h, provider),
      h.span
        .class("provider-text")
        .children(
          h.span.class("provider-name").children(providerNames[provider]),
          " ",
          h.span.class("provider-ways").children(ways),
        ),
      Icon(h, ChevronRight),
    );

const KeyAsk = (h: H, title: string, provider: Provider, keying: Keying, done: boolean) => {
  const name = providerNames[provider];
  const placeholder = `Paste your ${name} API key`;

  return h.form
    .key("model-ask")
    .class("ask", "paper", "model-card", keying.failed && "rejected")
    .attrs({ "aria-labelledby": title })
    .on("submit", ModelCardMessage.RequestedConnectKey())
    .children(
      h.div
        .key(`${provider}-key`)
        .class("step")
        .children(
          AskHead(
            h,
            {
              id: title,
              mark: Logo(h, provider),
              title: `Give Lumkin an ${name} API key`,
              back: !done && ModelCardMessage.RequestedCancelKey(),
              disabled: keying.connecting,
            },
            AskFlag(
              h,
              keying.failed
                ? "That didn't go through. Check your connection, and try again."
                : null,
            ),
          ),
          h.input
            .class("ask-key")
            .attrs({
              type: "password",
              placeholder,
              "aria-label": placeholder,
              autocomplete: "off",
              spellcheck: "false",
            })
            .value(keying.key)
            .disabled(keying.connecting)
            .on("input", ({ value }) => ModelCardMessage.UpdatedKey({ text: value })),
          h.p.class("ask-note").children("Kept encrypted, and never shown to the model."),
          done
            ? Connected(h)
            : h.div.class("ask-actions").children(
                h.button
                  .class("button", "primary")
                  .attr("type", "submit")
                  .disabled(keying.connecting || keying.key.trim() === "")
                  .children(keying.connecting ? "Connecting…" : "Connect"),
              ),
        ),
    );
};

const SignInSteps = (h: H, signingIn: SigningIn, done: boolean) => {
  const words = signInWords;
  const ready = signingIn.url !== null && !signingIn.finishing;

  return [
    signingIn.failed &&
      h.p
        .class("ask-flag")
        .attr("role", "alert")
        .children(`That didn't work. ${words.open} again, and paste what it ends on.`),
    h.ol.class("steps").children(
      h.li.children(
        signingIn.url === null
          ? h.span.class("button", "ask-open", "waiting").children("Getting a link…")
          : h.a
              .class("button", "ask-open")
              .attrs({ href: signingIn.url, target: "_blank", rel: "noreferrer" })
              .children(words.open, Icon(h, ArrowUpRight).class("external")),
      ),
      h.li.children(
        h.p.class("ask-note").children(words.answer),
        h.input
          .class("ask-key")
          .attrs({
            type: "text",
            placeholder: words.placeholder,
            "aria-label": words.placeholder,
            autocomplete: "off",
            autocapitalize: "off",
            spellcheck: "false",
          })
          .value(signingIn.answer)
          .disabled(!ready)
          .on("input", ({ value }) => ModelCardMessage.UpdatedSignInAnswer({ text: value })),
      ),
    ),
    done
      ? Connected(h)
      : h.div.class("ask-actions").children(
          h.button
            .class("button", "quiet")
            .attr("type", "button")
            .disabled(signingIn.finishing)
            .on("click", ModelCardMessage.RequestedCancelSignIn())
            .children("Back"),
          h.button
            .class("button", "primary")
            .attr("type", "submit")
            .disabled(!ready || signingIn.answer.trim() === "")
            .children(signingIn.finishing ? "Signing in…" : "Finish"),
        ),
  ];
};

export const startFor = (connection: string | null) =>
  connection === "claude_plan" ? ("claude" as const) : ("providers" as const);

export const ModelCardNoDeps = Html.component({
  name: "ModelCard",
  props: Schema.Struct({
    start: Schema.Literals(["providers", "claude"]),
    welcome: Schema.NullOr(Schema.Literals(["connected", "fading", "going"])),
    asking: Schema.optionalKey(Schema.Struct({ thread: ThreadId, toolCallId: Schema.String })),
  }),
  model: Schema.Struct({
    provider: Schema.NullOr(Provider),
    signingIn: Schema.NullOr(Steps),
    claude: Schema.NullOr(ClaudeState),
    keying: Schema.NullOr(Keying),
    flag: Schema.NullOr(Schema.String),
    connected: Schema.Boolean,
    declining: Schema.Boolean,
  }),
  message: ModelCardMessage,
  events: ModelCardEvents,
}).make({
  init: ($) =>
    $.props.start === "claude"
      ? $.set({
          provider: "anthropic",
          signingIn: null,
          claude: checking,
          keying: null,
          flag: null,
          connected: false,
          declining: false,
        }).run(CheckClaude.make())
      : $.set({
          provider: null,
          signingIn: null,
          claude: null,
          keying: null,
          flag: null,
          connected: false,
          declining: false,
        }),
  update: {
    PickedProvider: ($, { provider }) =>
      provider === "anthropic"
        ? $.evolve({ provider, claude: checking, flag: null }).run(CheckClaude.make())
        : $.evolve({ provider, flag: null }),
    RequestedProviders: ($) => {
      const back = $.evolve({
        provider: null,
        signingIn: null,
        claude: null,
        keying: null,
        flag: null,
      });

      return $.model.claude?.state === "downloading" ? back.run(CancelClaudeDownload.make()) : back;
    },
    CancelledClaudeDownload: ($) => $.model,
    FoundNoClaude: ($) =>
      $.evolve({ claude: (claude) => claude && { state: "absent", plan: null } }),
    RequestedSignIn: ($) =>
      $.evolve({
        flag: null,
        signingIn: { url: null, answer: "", finishing: false, failed: false },
      }).run(StartSignIn.make()),
    GotSignInLink: ($, { url }) =>
      $.evolve({ signingIn: (signingIn) => signingIn && { ...signingIn, url } }),
    FailedSignInLink: ($) =>
      $.evolve({
        signingIn: null,
        flag: "That didn't start signing in. Check your connection, and try again.",
      }),
    UpdatedSignInAnswer: ($, { text }) =>
      $.evolve({
        signingIn: (signingIn) => signingIn && { ...signingIn, answer: text, failed: false },
      }),
    RequestedFinishSignIn: ($) => {
      const signingIn = $.model.signingIn;

      return signingIn === null ||
        signingIn.url === null ||
        signingIn.finishing ||
        signingIn.answer.trim() === ""
        ? $.model
        : $.evolve({ signingIn: { ...signingIn, finishing: true } }).run(
            FinishSignIn.make({ address: signingIn.answer }),
          );
    },
    SignedIn: ($) => $.evolve({ connected: true }).emit(ModelCardEvents.Connected()),
    FailedSignIn: ($) =>
      $.evolve({
        signingIn: (signingIn) =>
          signingIn && { ...signingIn, url: null, answer: "", finishing: false, failed: true },
      }).run(StartSignIn.make()),
    RequestedCancelSignIn: ($) => $.evolve({ signingIn: null }),
    RequestedKey: ($) => {
      const keying = { key: "", connecting: false, failed: false };

      return $.model.claude?.state === "downloading"
        ? $.evolve({ keying, flag: null, claude: { state: "absent", plan: null } }).run(
            CancelClaudeDownload.make(),
          )
        : $.evolve({ keying, flag: null });
    },
    UpdatedKey: ($, { text }) =>
      $.evolve({ keying: (keying) => keying && { ...keying, key: text, failed: false } }),
    RequestedConnectKey: ($) => {
      const { keying, provider } = $.model;

      return provider === null || keying === null || keying.connecting || keying.key.trim() === ""
        ? $.model
        : $.evolve({ keying: { ...keying, connecting: true } }).run(
            ConnectKey.make({ provider, key: keying.key }),
          );
    },
    ConnectedKey: ($) => $.evolve({ connected: true }).emit(ModelCardEvents.Connected()),
    FailedKey: ($) =>
      $.evolve({ keying: (keying) => keying && { ...keying, connecting: false, failed: true } }),
    RequestedCancelKey: ($) => $.evolve({ keying: null }),
    RequestedCheckClaude: ($) => $.evolve({ claude: checking }).run(CheckClaude.make()),
    CheckedClaude: ($, { signedIn, plan }) =>
      $.evolve({
        claude: (claude) => claude && { state: signedIn ? "signed-in" : "signed-out", plan },
      }),
    FailedCheckClaude: ($) =>
      $.evolve({ claude: (claude) => claude && { state: "unavailable", plan: null } }),
    DownloadingClaude: ($, { received, total }) =>
      $.model.claude === null
        ? $.model
        : $.evolve({
            claude: {
              state: "downloading",
              plan: null,
              ...(total === null ? {} : { download: { received, total } }),
            },
          }).run(WaitForClaudeDownload.make()),
    WaitedForClaudeDownload: ($) =>
      $.model.claude?.state === "downloading" ? $.run(CheckClaude.make()) : $.model,
    FailedClaudeDownload: ($) =>
      $.evolve({ claude: (claude) => claude && { state: "download-failed", plan: null } }),
    RequestedClaudeDownload: ($) =>
      $.evolve({ claude: { state: "downloading", plan: null } }).run(DownloadClaude.make()),
    RequestedClaudeSignIn: ($) =>
      $.evolve({ claude: (claude) => claude && { ...claude, state: "signing-in" } }),
    ClosedClaudeSignIn: ($, { code }) =>
      code === 4000
        ? $.evolve({ claude: (claude) => claude && { ...claude, state: "no-sign-in" } })
        : $.evolve({ claude: checking }).run(CheckClaude.make()),
    RequestedCancelClaudeSignIn: ($) => $.evolve({ claude: checking }).run(CheckClaude.make()),
    RequestedUseClaude: ($) =>
      $.evolve({
        claude: (claude) => claude && { ...claude, state: "connecting" },
        flag: null,
      }).run(UseClaude.make()),
    UsedClaude: ($) => $.evolve({ connected: true }).emit(ModelCardEvents.Connected()),
    FailedUseClaude: ($) =>
      $.evolve({
        claude: (claude) => claude && { ...claude, state: "signed-in" },
        flag: "That didn't connect. Check your connection, and try again.",
      }),
    RequestedDecline: ($) => {
      const asking = $.props.asking;

      return asking === undefined || $.model.declining
        ? $.model
        : $.evolve({ declining: true, flag: null }).run(DeclineModelAsk.make(asking));
    },
    SucceededDeclineAsk: ($) => $.evolve({ declining: false }),
    FailedDeclineAsk: ($) =>
      $.evolve({
        declining: false,
        flag: "That didn't go through. Check your connection, and try again.",
      }),
    Left: ($) => $.emit(ModelCardEvents.Left()),
  },
  view: (h, { provider, signingIn, claude, keying, flag, connected, declining }) => {
    const welcome = h.props.welcome;
    const card = ModelAsk(
      h,
      provider,
      signingIn,
      keying,
      claude,
      flag,
      welcome !== null || connected,
      h.props.asking === undefined ? null : declining,
    );

    return welcome === null
      ? card
      : card.onMount(
          CardLeaves({ going: welcome === "going" }).pipe(Mount.map(() => ModelCardMessage.Left())),
        );
  },
});

export const ModelCard = ModelCardNoDeps.pipe(
  Component.provide([
    StartSignIn.layer,
    FinishSignIn.layer,
    ConnectKey.layer,
    CheckClaude.layer,
    CancelClaudeDownload.layer,
    DownloadClaude.layer,
    UseClaude.layer,
    DeclineModelAsk.layer,
  ]),
);
