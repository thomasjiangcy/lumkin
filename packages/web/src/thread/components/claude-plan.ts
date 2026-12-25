import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { Logo } from "#components/logos.ts";
import { AskFlag, AskHead, Connected, Download, DownloadBar, downloadWords } from "./ask.ts";
import { words } from "#words.ts";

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
  download: Schema.optionalKey(Download),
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

const claudeStatus: Readonly<Record<Claude["state"], string>> = {
  checking: words.buttonsChecking,
  absent: words.claudeCardNeedsDownload,
  downloading: words.buttonsDownloading,
  "download-failed": words.claudeCardCouldNotDownload,
  "signed-out": words.claudeCardSignedOut,
  "signing-in": words.buttonsSigningIn,
  "signed-in": words.claudeCardSignedIn,
  connecting: words.claudeCardSignedIn,
  unavailable: words.claudeCardCouldNotCheck,
  "no-sign-in": words.claudeCardCouldNotOpen,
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
      h.span.class("plan-name").children(claude.plan ?? words.servicesClaudePlan),
      h.span
        .class("plan-status", flagged && "flagged")
        .attr("role", "status")
        .children(download === undefined ? claudeStatus[claude.state] : downloadWords(download)),
    ),
  );
  const action =
    claude.state === "downloading"
      ? DownloadBar(h, download)
      : claude.state === "unavailable" || claude.state === "download-failed"
        ? h.button
            .class("button")
            .attr("type", "button")
            .on("click", claude.state === "unavailable" ? on.checkAgain : on.download)
            .children(words.buttonsTryAgain)
        : claude.state === "absent"
          ? h.button
              .class("button", "primary")
              .attr("type", "button")
              .on("click", on.download)
              .children(words.buttonsContinue)
          : claude.state === "no-sign-in"
            ? h.button
                .class("button")
                .attr("type", "button")
                .on("click", on.signIn)
                .children(words.buttonsTryAgain)
            : claude.state === "signed-out"
              ? h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .on("click", on.signIn)
                  .children(words.buttonsSignIn)
              : (claude.state === "signed-in" || claude.state === "connecting") &&
                !done &&
                h.button
                  .class("button", "primary")
                  .attr("type", "button")
                  .disabled(claude.state === "connecting")
                  .on("click", on.use)
                  .children(
                    claude.state === "connecting" ? words.buttonsConnecting : words.buttonsUseIt,
                  );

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
              title: words.cardsSignInWithPlan,
              back: !signingIn && !done && on.back,
              disabled: claude.state === "connecting",
            },
            AskFlag(h, flag),
          ),
          h.div.class("ask-row").children(plan, action),
          claude.state === "download-failed" &&
            h.p.class("ask-note").children(words.claudeCardCheckServer),
          done && Connected(h),
          signingIn && [
            h.div
              .key("claude-sign-in")
              .class("terminal")
              .attr("data-unsent", "")
              .attr("aria-label", words.claudeCardSignIn)
              .onMount(ClaudeSignIn().pipe(Mount.map(on.closedSignIn))),
            h.div
              .class("ask-actions")
              .children(
                h.button
                  .class("button", "quiet")
                  .attr("type", "button")
                  .on("click", on.cancelSignIn)
                  .children(words.buttonsCancel),
              ),
          ],
          !signingIn &&
            !done &&
            h.button
              .class("ask-other", "reach")
              .attr("type", "button")
              .disabled(claude.state === "connecting")
              .on("click", on.useKey)
              .children(words.modelCardOrUseKey({ service: words.servicesAnthropicApi })),
        ),
    );
};
