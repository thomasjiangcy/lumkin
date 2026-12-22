import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { Logo } from "#components/logos.ts";
import { AskFlag, AskHead, Connected } from "./ask.ts";

export const ClaudeState = Schema.Struct({
  state: Schema.Literals([
    "checking",
    "absent",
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
  download: Schema.optionalKey(Schema.Struct({ received: Schema.Number, total: Schema.Number })),
});

export const checking = { state: "checking", plan: null } as const;

export type Claude = typeof ClaudeState.Type;

export interface ClaudeAskMessages<M> {
  readonly checkAgain: M;
  readonly download: M;
  readonly signIn: M;
  readonly closedSignIn: (code: number) => M;
  readonly cancelSignIn: M;
  readonly use: M;
  readonly back: M;
  readonly useKey: M;
}

export const ClaudeSignIn = Mount.make("ClaudeSignIn", {}, (element: HTMLElement) =>
  Effect.callback<number>((resume) => {
    let socket: WebSocket | undefined;
    let terminal: { destroy(): void } | undefined;

    const openLink = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement) {
        event.preventDefault();
        event.stopPropagation();
        window.open(link.href, "_blank", "noopener,noreferrer");
      }
    };
    element.addEventListener("click", openLink, true);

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

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

const claudeStatus: Readonly<Record<Claude["state"], string>> = {
  checking: "Checking Claude Code…",
  absent: "Signs in with Claude Code",
  downloading: "Downloading Claude Code…",
  "download-failed": "Couldn't download Claude Code",
  "signed-out": "Claude Code here isn't signed in",
  "signing-in": "Signing in to Claude Code here",
  "signed-in": "Signed in to Claude Code here",
  connecting: "Signed in to Claude Code here",
  unavailable: "Couldn't check Claude Code",
  "no-sign-in": "Couldn't open Claude Code's sign-in",
};

export const ClaudeAsk = <M>(
  h: Html.H<M>,
  title: string,
  claude: Claude,
  flag: string | null,
  done: boolean,
  on: ClaudeAskMessages<M>,
) => {
  const signingIn = claude.state === "signing-in";
  const flagged =
    claude.state === "unavailable" ||
    claude.state === "no-sign-in" ||
    claude.state === "download-failed";
  const download = claude.state === "downloading" ? claude.download : undefined;
  const plan = h.div.class("plan").children(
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
            .on("click", claude.state === "unavailable" ? on.checkAgain : on.download)
            .children("Try again")
        : claude.state === "absent"
          ? h.button
              .class("button", "primary")
              .attr("type", "button")
              .on("click", on.download)
              .children("Continue")
          : claude.state === "no-sign-in"
            ? h.button
                .class("button")
                .attr("type", "button")
                .on("click", on.signIn)
                .children("Try again")
            : claude.state === "signed-out"
              ? h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .on("click", on.signIn)
                  .children("Sign in")
              : (claude.state === "signed-in" || claude.state === "connecting") &&
                !done &&
                h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .disabled(claude.state === "connecting")
                  .on("click", on.use)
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
            {
              id: title,
              mark: Logo(h, "anthropic"),
              title: "Sign in with a plan you already have",
              back: !signingIn && !done && on.back,
              disabled: claude.state === "connecting",
            },
            AskFlag(h, flag),
          ),
          h.div.class("ask-row").children(plan, action),
          claude.state === "absent" &&
            h.p
              .class("ask-note")
              .children(
                "You sign in with Claude Code, Anthropic's own program. Lumkin has to download it first: about 150 MB, kept with its own data.",
              ),
          claude.state === "downloading" &&
            h.p.class("ask-note").children("Only the first time. Going back stops it."),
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
              .onMount(ClaudeSignIn().pipe(Mount.map(on.closedSignIn))),
            h.div
              .class("ask-actions")
              .children(
                h.button
                  .class("button", "quiet")
                  .attr("type", "button")
                  .on("click", on.cancelSignIn)
                  .children("Cancel"),
              ),
          ],
          !signingIn &&
            !done &&
            h.button
              .class("ask-other")
              .attr("type", "button")
              .disabled(claude.state === "connecting")
              .on("click", on.useKey)
              .children("Or use an Anthropic API key"),
        ),
    );
};
