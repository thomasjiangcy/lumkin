import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Redacted, Schema, Stream } from "effect";
import { HttpApiClient } from "effect/http-api";

import { ClaudeStatus, LumkinApi } from "@lumkin/api";
import { Arrow, Check, External } from "#components/icons.ts";
import { logos } from "#components/logos.ts";
import { Provider, providerNames } from "#domain/providers.ts";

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
  DownloadingClaude: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  WaitedForClaudeDownload: {},
  FailedClaudeDownload: {},
  RequestedRetryClaudeDownload: {},
  RequestedClaudeSignIn: {},
  ClosedClaudeSignIn: { code: Schema.Int },
  RequestedCancelClaudeSignIn: {},
  RequestedUseClaude: {},
  UsedClaude: {},
  FailedUseClaude: {},
  Left: {},
});

/** The model is connected, and later the card has gone, once the page has said so. */
export const ModelCardEvents = UiSchema.TaggedEnum({ Connected: {}, Left: {} });

type H = Html.H<typeof ModelCardMessage.Type>;

const ease = "cubic-bezier(0.22, 0.9, 0.3, 1)";

/** A sign-in under way: the link once the server has made it, and what's pasted back. */
const Steps = Schema.Struct({
  url: Schema.NullOr(Schema.String),
  answer: Schema.String,
  finishing: Schema.Boolean,
  failed: Schema.Boolean,
});

/** Claude Code on the server: whether it's there and signed in, and the plan it's signed in to. */
const ClaudeState = Schema.Struct({
  state: Schema.Literals([
    "checking",
    "downloading",
    "download-failed",
    "signed-out",
    "signing-in",
    "signed-in",
    "connecting",
    "unavailable",
    "no-sign-in",
  ]),
  plan: Schema.NullOr(Schema.String),
  // How much of Claude Code has come, in bytes, while it downloads.
  download: Schema.optionalKey(Schema.Struct({ received: Schema.Number, total: Schema.Number })),
});

const checking = { state: "checking", plan: null } as const;

/** An API key being given, in place of a plan. */
const Keying = Schema.Struct({
  key: Schema.String,
  connecting: Schema.Boolean,
  failed: Schema.Boolean,
});

type SigningIn = typeof Steps.Type;
type Claude = typeof ClaudeState.Type;
type Keying = typeof Keying.Type;

/** Asks the server where the owner signs in to ChatGPT. Each link works once. */
export class StartSignIn extends Command.Service<StartSignIn>()("conversation/StartSignIn", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.signInToChatGpt().pipe(
          Effect.match({
            onSuccess: ({ url }) => ModelCardMessage.GotSignInLink({ url }),
            onFailure: () => ModelCardMessage.FailedSignInLink(),
          }),
        );
    }),
  );
}

/** Finishes signing in to ChatGPT, with the address the owner's browser ended up on. */
export class FinishSignIn extends Command.Service<FinishSignIn>()("conversation/FinishSignIn", {
  args: { address: Schema.String },
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return ({ address }) =>
        lumkin.connections.finishChatGpt({ payload: { address: Redacted.make(address) } }).pipe(
          Effect.match({
            onSuccess: () => ModelCardMessage.SignedIn(),
            onFailure: () => ModelCardMessage.FailedSignIn(),
          }),
        );
    }),
  );
}

/** Connects the model with a provider's API key. Nothing checks it: the first call shows if it works. */
export class ConnectKey extends Command.Service<ConnectKey>()("conversation/ConnectKey", {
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
            ? lumkin.connections.connectOpenAi({ payload })
            : lumkin.connections.connectAnthropic({ payload })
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

/** What the page hears of the Claude Code on Lumkin's machine, or of its download. */
const heardOf = (status: typeof ClaudeStatus.Type) => {
  switch (status._tag) {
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

/**
 * Asks whether the Claude Code on Lumkin's machine is signed in to a plan. A release downloads it
 * the first time, and answers how that's going.
 */
export class CheckClaude extends Command.Service<CheckClaude>()("conversation/CheckClaude", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.claudeStatus().pipe(
          Effect.match({
            onSuccess: heardOf,
            onFailure: () => ModelCardMessage.FailedCheckClaude(),
          }),
        );
    }),
  );
}

/** Downloads Claude Code again, after its download failed. */
export class RetryClaudeDownload extends Command.Service<RetryClaudeDownload>()(
  "conversation/RetryClaudeDownload",
  { success: ModelCardMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.retryClaudeDownload().pipe(
          Effect.match({
            onSuccess: heardOf,
            onFailure: () => ModelCardMessage.FailedClaudeDownload(),
          }),
        );
    }),
  );
}

/** Waits before asking again how Claude Code's download is going. */
export const WaitForClaudeDownload = Command.make("WaitForClaudeDownload", {}, () =>
  Effect.as(Effect.sleep(2000), ModelCardMessage.WaitedForClaudeDownload()),
);

/** Makes the owner's Claude plan the model, through the Claude Code signed in on Lumkin's machine. */
export class UseClaude extends Command.Service<UseClaude>()("conversation/UseClaude", {
  success: ModelCardMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const lumkin = yield* HttpApiClient.make(LumkinApi);

      return () =>
        lumkin.connections.connectClaude({ payload: {} }).pipe(
          Effect.match({
            onSuccess: () => ModelCardMessage.UsedClaude(),
            onFailure: () => ModelCardMessage.FailedUseClaude(),
          }),
        );
    }),
  );
}

/**
 * Claude Code's own sign-in, running on Lumkin's machine, shown in a terminal: what it prints comes
 * here as it is, and what's typed goes back. Ends with the socket's close code once it's over.
 */
export const ClaudeSignIn = Mount.make("ClaudeSignIn", {}, (element: HTMLElement) =>
  Effect.callback<number>((resume) => {
    let socket: WebSocket | undefined;
    let terminal: { destroy(): void } | undefined;

    // A tap opens a link, not only Cmd- or Ctrl-click, so it works on a phone.
    const openLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement) {
        event.preventDefault();
        event.stopPropagation();
        window.open(link.href, "_blank", "noopener,noreferrer");
      }
    };
    element.addEventListener("click", openLink, true);

    // Loaded only now, so the page stays small for everyone else.
    Promise.all([import("@wterm/dom"), import("@wterm/ghostty")])
      .then(async ([{ WTerm }, { GhosttyCore }]) => {
        const send = (message: object) => {
          if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
        };
        const term = new WTerm(element, {
          core: await GhosttyCore.load(),
          autoResize: true,
          onData: (input) => send({ input }),
          onResize: (columns, rows) => send({ columns, rows }),
        });
        terminal = term;
        await term.init();
        const scheme = location.protocol === "https:" ? "wss" : "ws";
        const query = `columns=${term.cols}&rows=${term.rows}`;
        socket = new WebSocket(`${scheme}://${location.host}/connections/claude/sign-in?${query}`);
        socket.binaryType = "arraybuffer";
        socket.addEventListener("message", (event) => term.write(event.data));
        socket.addEventListener("close", (event) => resume(Effect.succeed(event.code)));
        term.focus();
      })
      .catch(() => resume(Effect.succeed(4000)));

    return Effect.sync(() => {
      element.removeEventListener("click", openLink, true);
      socket?.close();
      terminal?.destroy();
    });
  }),
);

/**
 * Takes the model card away once it has said it's connected. It's drawn where it was, out of the
 * way, as it fades, while the greeting above it slides down into its place.
 */
export const CardLeaves = Mount.make(
  "CardLeaves",
  { args: { going: Schema.Boolean } },
  (card: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const column = card.parentElement;
      const hello = column?.querySelector<HTMLElement>(":scope > .hello") ?? null;
      // Read before anything changes, which is while it isn't going yet.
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
      // It travels further than anything else on the page, so it eases in as well as out.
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
          // Its way in holds its opacity and transform, so it ends for these to move.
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

/**
 * How signing in to ChatGPT goes. Lumkin may run on another machine, where OpenAI's sign-in can't
 * hand back to it by itself, so the owner brings back the address it ends on.
 */
const signInWords = {
  open: "Sign in to ChatGPT",
  answer: "You'll end up on a page that won't load. Copy its address, and paste it here.",
  placeholder: "http://127.0.0.1:1455/auth/callback?…",
};

const Logo = (h: H, logo: keyof typeof logos) =>
  h.svg
    .class("logo")
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(
      logos[logo].map((d) => h.path.attrs({ d, fill: "currentColor", "fill-rule": "evenodd" })),
    );

/** Where the buttons were, once the model is connected. */
const Connected = (h: H) =>
  h.div
    .class("ask-actions")
    .children(h.span.class("connected").attr("role", "status").children(Check(h), "Connected"));

/**
 * Asks for a model to think with. Nothing else can happen without one, so it can't be put off. The
 * owner picks a provider first, then how to connect it: OpenAI's ChatGPT plan, or an API key.
 * Once signing in, the plan stays shown, with the steps under it.
 */
const ModelAsk = (
  h: H,
  provider: Provider | null,
  steps: SigningIn | null,
  keying: Keying | null,
  claude: Claude | null,
  flag: string | null,
  done: boolean,
) => {
  const title = "model-ask-title";

  // Each step is keyed, so a new one fades in. The card keeps its key, so it doesn't rise again.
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
            h.div
              .class("providers")
              .children(
                ProviderChoice(h, "openai", "ChatGPT plan or API key"),
                ProviderChoice(h, "anthropic", "Claude plan or API key"),
              ),
          ),
      );
  }

  if (keying !== null) {
    return KeyAsk(h, title, provider, keying, done);
  }

  if (provider === "anthropic" && claude !== null) {
    return ClaudeAsk(h, title, claude, flag, done);
  }

  const plan = h.div
    .class("plan")
    .children(Logo(h, "openai"), h.span.class("plan-name").children("ChatGPT"));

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
            title,
            "Sign in with a plan you already have",
            // Signing in has its own way back, under it.
            steps === null && ModelCardMessage.RequestedProviders(),
          ),
          Flag(h, flag),
          steps === null
            ? h.div
                .class("ask-row")
                .children(
                  plan,
                  h.button.class("button", "primary").attr("type", "submit").children("Sign in"),
                )
            : [h.div.class("ask-row").children(plan), ...SignInSteps(h, steps, done)],
          steps === null &&
            h.button
              .class("ask-other")
              .attr("type", "button")
              .on("click", ModelCardMessage.RequestedKey())
              .children("Or use an OpenAI API key"),
        ),
    );
};

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

const claudeStatus: Readonly<Record<Claude["state"], string>> = {
  checking: "Checking Claude Code…",
  downloading: "Downloading Claude Code…",
  "download-failed": "Couldn't download Claude Code",
  "signed-out": "Claude Code here isn't signed in",
  "signing-in": "Signing in to Claude Code here",
  "signed-in": "Signed in to Claude Code here",
  connecting: "Signed in to Claude Code here",
  unavailable: "Couldn't check Claude Code",
  "no-sign-in": "Couldn't open Claude Code's sign-in",
};

/** Claude's plan, through the Claude Code on the server, which keeps its own sign-in. */
const ClaudeAsk = (h: H, title: string, claude: Claude, flag: string | null, done: boolean) => {
  const signingIn = claude.state === "signing-in";
  const flagged =
    claude.state === "unavailable" ||
    claude.state === "no-sign-in" ||
    claude.state === "download-failed";
  const download = claude.state === "downloading" ? claude.download : undefined;
  const plan = h.div.class("plan").children(
    Logo(h, "anthropic"),
    h.span.class("plan-text").children(
      h.span.class("plan-name").children(claude.plan ?? "Claude"),
      h.span
        .class("plan-status", flagged && "flagged")
        .attr("role", "status")
        .children(
          download === undefined
            ? claudeStatus[claude.state]
            : `Downloading Claude Code · ${megabytes(download.received)} of ${megabytes(download.total)} MB`,
        ),
    ),
  );
  const action =
    claude.state === "downloading"
      ? h.progress.class("download").attrs({
          max: String(download?.total ?? 1),
          ...(download === undefined ? {} : { value: String(download.received) }),
          "aria-label": "Claude Code's download",
        })
      : claude.state === "unavailable" || claude.state === "download-failed"
        ? h.button
            .class("button")
            .attr("type", "button")
            .on(
              "click",
              claude.state === "unavailable"
                ? ModelCardMessage.RequestedCheckClaude()
                : ModelCardMessage.RequestedRetryClaudeDownload(),
            )
            .children("Try again")
        : claude.state === "no-sign-in"
          ? h.button
              .class("button")
              .attr("type", "button")
              .on("click", ModelCardMessage.RequestedClaudeSignIn())
              .children("Try again")
          : claude.state === "signed-out"
            ? h.button
                .class("button", "primary")
                .attr("type", "button")
                .on("click", ModelCardMessage.RequestedClaudeSignIn())
                .children("Sign in")
            : (claude.state === "signed-in" || claude.state === "connecting") &&
              !done &&
              h.button
                .class("button", "primary")
                .attr("type", "button")
                .disabled(claude.state === "connecting")
                .on("click", ModelCardMessage.RequestedUseClaude())
                .children(claude.state === "connecting" ? "Connecting…" : "Use it");

  return h.form
    .key("model-ask")
    .class("ask", "paper", "model-card")
    .attrs({ "aria-labelledby": title })
    .children(
      h.div
        .key("anthropic")
        .class("step")
        .children(
          AskHead(
            h,
            title,
            "Sign in with a plan you already have",
            !signingIn && !done && ModelCardMessage.RequestedProviders(),
            claude.state === "connecting",
          ),
          Flag(h, flag),
          h.div.class("ask-row").children(plan, action),
          claude.state === "downloading" &&
            h.p
              .class("ask-note")
              .children("Only the first time, about 140 MB. Lumkin keeps it with its own data."),
          claude.state === "download-failed" &&
            h.p
              .class("ask-note")
              .children(
                "Lumkin gets it from Anthropic, at downloads.claude.ai. Check that this server can reach it.",
              ),
          done && Connected(h),
          claude.state === "signed-out" &&
            h.p
              .class("ask-note")
              .children(
                "Sign in opens Claude Code's own sign-in, running on your server. What you type there goes to Claude Code, and Lumkin keeps none of it.",
              ),
          signingIn && [
            h.div
              .key("claude-sign-in")
              .class("terminal")
              .attr("aria-label", "Claude Code's sign-in")
              .onMount(
                ClaudeSignIn().pipe(
                  Mount.map((code) => ModelCardMessage.ClosedClaudeSignIn({ code })),
                ),
              ),
            h.div
              .class("ask-actions")
              .children(
                h.button
                  .class("button", "quiet")
                  .attr("type", "button")
                  .on("click", ModelCardMessage.RequestedCancelClaudeSignIn())
                  .children("Cancel"),
              ),
          ],
          !signingIn &&
            !done &&
            h.button
              .class("ask-other")
              .attr("type", "button")
              .disabled(claude.state === "connecting")
              .on("click", ModelCardMessage.RequestedKey())
              .children("Or use an Anthropic API key"),
        ),
    );
};

/** A provider, pressed whole: its mark, its name and the ways it connects. */
const ProviderChoice = (h: H, provider: Provider, ways: string) =>
  h.button
    .class("provider")
    .attr("type", "button")
    .on("click", ModelCardMessage.PickedProvider({ provider }))
    .children(
      Logo(h, provider),
      h.span.class("provider-text").children(
        h.span.class("provider-name").children(providerNames[provider]),
        // Read as two words, not one. In the flex row, it takes no room.
        " ",
        h.span.class("provider-ways").children(ways),
      ),
      Arrow(h, "M6 3.5 10.5 8 6 12.5"),
    );

/** The card's title, with a way back a step before it when there is one. */
const AskHead = (
  h: H,
  id: string,
  title: string,
  back: typeof ModelCardMessage.Type | false,
  disabled = false,
) =>
  h.div
    .class("ask-head")
    .children(
      back !== false &&
        h.button
          .class("ask-back")
          .attrs({ type: "button", "aria-label": "Back" })
          .disabled(disabled)
          .on("click", back)
          .children(Arrow(h, "M10 3.5 5.5 8 10 12.5")),
      h.p.class("ask-title").attr("id", id).children(title),
    );

/** What's typed goes to the server, never to the model. */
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
            title,
            `Give Lumkin an ${name} API key`,
            !done && ModelCardMessage.RequestedCancelKey(),
            keying.connecting,
          ),
          keying.failed &&
            h.p
              .class("ask-flag")
              .attr("role", "alert")
              .children("That didn't go through. Check your connection, and try again."),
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

/** The plan's page opens in a new tab, and what it ends on comes back here. */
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
              .children(words.open, External(h)),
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

const Flag = (h: H, flag: string | null) =>
  flag !== null && h.p.class("ask-flag").attr("role", "alert").children(flag);

/**
 * Asks for a model to think with, until one is connected. It says when it is, and the page says
 * when it's welcomed: the card says Connected, then goes.
 */
export const ModelCardNoDeps = Html.component({
  name: "ModelCard",
  props: Schema.Struct({
    // Where it opens: the providers, or Claude's plan when its sign-in has lapsed.
    start: Schema.Literals(["providers", "claude"]),
    // How far the page is in welcoming the owner, once the model is connected.
    welcome: Schema.NullOr(Schema.Literals(["connected", "fading", "going"])),
  }),
  model: Schema.Struct({
    // The provider picked, once the owner has picked one.
    provider: Schema.NullOr(Provider),
    // Signing in to ChatGPT, if under way.
    signingIn: Schema.NullOr(Steps),
    // Claude Code on the server, once Anthropic is picked.
    claude: Schema.NullOr(ClaudeState),
    // Giving an API key, if under way.
    keying: Schema.NullOr(Keying),
    // What went wrong with the last thing tried, said in the card.
    flag: Schema.NullOr(Schema.String),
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
        }).run(CheckClaude.make())
      : $.set({ provider: null, signingIn: null, claude: null, keying: null, flag: null }),
  update: {
    PickedProvider: ($, { provider }) =>
      provider === "anthropic"
        ? $.evolve({ provider, claude: checking, flag: null }).run(CheckClaude.make())
        : $.evolve({ provider, flag: null }),
    RequestedProviders: ($) =>
      $.evolve({ provider: null, signingIn: null, claude: null, keying: null, flag: null }),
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
    // The card stays, to say so, until the page has welcomed the owner.
    SignedIn: ($) => $.emit(ModelCardEvents.Connected()),
    // Each link works once, so a new one is needed.
    FailedSignIn: ($) =>
      $.evolve({
        signingIn: (signingIn) =>
          signingIn && { ...signingIn, url: null, answer: "", finishing: false, failed: true },
      }).run(StartSignIn.make()),
    RequestedCancelSignIn: ($) => $.evolve({ signingIn: null }),
    RequestedKey: ($) =>
      $.evolve({ keying: { key: "", connecting: false, failed: false }, flag: null }),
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
    ConnectedKey: ($) => $.emit(ModelCardEvents.Connected()),
    FailedKey: ($) =>
      $.evolve({ keying: (keying) => keying && { ...keying, connecting: false, failed: true } }),
    RequestedCancelKey: ($) => $.evolve({ keying: null }),
    RequestedCheckClaude: ($) => $.evolve({ claude: checking }).run(CheckClaude.make()),
    // Not if the owner went back meanwhile.
    CheckedClaude: ($, { signedIn, plan }) =>
      $.evolve({
        claude: (claude) => claude && { state: signedIn ? "signed-in" : "signed-out", plan },
      }),
    FailedCheckClaude: ($) =>
      $.evolve({ claude: (claude) => claude && { state: "unavailable", plan: null } }),
    // Asked again in a moment, while the owner is still on the step.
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
    RequestedRetryClaudeDownload: ($) =>
      $.evolve({ claude: { state: "downloading", plan: null } }).run(RetryClaudeDownload.make()),
    RequestedClaudeSignIn: ($) =>
      $.evolve({ claude: (claude) => claude && { ...claude, state: "signing-in" } }),
    // Over, however it ended: Claude Code says whether it's signed in now.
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
    UsedClaude: ($) => $.emit(ModelCardEvents.Connected()),
    FailedUseClaude: ($) =>
      $.evolve({
        claude: (claude) => claude && { ...claude, state: "signed-in" },
        flag: "That didn't connect. Check your connection, and try again.",
      }),
    Left: ($) => $.emit(ModelCardEvents.Left()),
  },
  view: (h, { provider, signingIn, claude, keying, flag }) => {
    const welcome = h.props.welcome;
    const card = ModelAsk(h, provider, signingIn, keying, claude, flag, welcome !== null);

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
    RetryClaudeDownload.layer,
    UseClaude.layer,
  ]),
);
