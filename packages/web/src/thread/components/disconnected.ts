import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { type ModelProvider, providerWords } from "@lumkin/api";
import { Logo } from "#components/logos.ts";
import { TelegramAsk, TelegramMark } from "./telegram-ask.ts";

const Disconnected = <M>(
  h: Html.H<M>,
  card: {
    readonly key: string;
    readonly mark: View.Content<M, never>;
    readonly title: string;
    readonly facts: View.Children<M, never>;
    readonly button: string;
    readonly pressed: M;
  },
) =>
  h.div
    .key(card.key)
    .class("ask", "paper", "disconnected")
    .attrs({ role: "alert", "aria-labelledby": `${card.key}-title` })
    .children(
      h.div
        .class("disconnected-head")
        .children(
          h.span
            .class("disconnected-mark")
            .children(
              card.mark,
              h.span.class("disconnected-badge").attr("aria-hidden", "true").children("!"),
            ),
          h.div
            .class("disconnected-words")
            .children(
              h.p.class("ask-title").attr("id", `${card.key}-title`).children(card.title),
              h.p.class("ask-facts").children(...card.facts),
            ),
        ),
      h.div
        .class("ask-actions")
        .children(
          h.button
            .class("button", "primary")
            .attr("type", "button")
            .on("click", card.pressed)
            .children(card.button),
        ),
    );

const modelFacts: Readonly<Record<typeof ModelProvider.Type, string>> = {
  chatgpt_plan: "It stopped accepting Lumkin's sign-in.",
  claude_plan: "Claude Code isn't signed in to it any more.",
  openai_api: "OpenAI stopped accepting the key.",
  anthropic_api: "Anthropic stopped accepting the key.",
};

export const ModelDisconnected = <M>(
  h: Html.H<M>,
  options: { readonly provider: typeof ModelProvider.Type; readonly reconnect: M },
) => {
  const plan = options.provider === "claude_plan";

  return Disconnected(h, {
    key: "model-disconnected",
    mark: Logo(
      h,
      options.provider === "claude_plan" || options.provider === "anthropic_api"
        ? "anthropic"
        : "openai",
    ),
    title: plan
      ? "Your Claude plan is signed out"
      : `Your ${providerWords[options.provider]} is disconnected`,
    facts: [
      `${modelFacts[options.provider]} Lumkin can't reply anywhere until you ${plan ? "sign in" : "connect it"} again.`,
    ],
    button: plan ? "Sign in again" : "Connect it again",
    pressed: options.reconnect,
  });
};

export const TelegramDisconnected = <M>(
  h: Html.H<M>,
  options: {
    readonly bot: string;
    readonly reconnecting: boolean;
    readonly reconnect: M;
    readonly cancel: M;
  },
) =>
  options.reconnecting
    ? TelegramAsk(h, {
        key: "telegram-reconnect",
        props: {
          id: "telegram-reconnect",
          thread: "main",
          toolCallIds: [],
          bot: options.bot,
          paired: true,
          reconnecting: true,
        },
        onEmit: { Cancelled: () => options.cancel },
      })
    : Disconnected(h, {
        key: "telegram-disconnected",
        mark: TelegramMark(h),
        title: "Your Telegram bot is disconnected",
        facts: [
          "Telegram stopped accepting ",
          h.span.class("handle").children(`@${options.bot}`),
          "'s token. Until you connect it again, your messages there don't reach Lumkin, and its replies can't go out.",
        ],
        button: "Connect it again",
        pressed: options.reconnect,
      });
