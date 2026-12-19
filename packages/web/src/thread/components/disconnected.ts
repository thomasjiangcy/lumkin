import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { ModelProvider } from "@lumkin/api/providers.ts";
import { Logo } from "#components/logos.ts";
import { connectionNames } from "#domain/providers.ts";
import { TelegramAsk, TelegramMark } from "./telegram-ask.ts";

const Disconnected = <M>(
  h: Html.H<M>,
  card: {
    readonly key: string;
    readonly mark: View.Content<M, never>;
    readonly name: string;
    readonly meaning: string;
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
              h.p
                .class("ask-title")
                .attr("id", `${card.key}-title`)
                .children(`${card.name} is disconnected`),
              h.p.class("ask-facts").children(card.meaning),
            ),
        ),
      h.div
        .class("ask-actions")
        .children(
          h.button
            .class("button", "primary")
            .attr("type", "button")
            .on("click", card.pressed)
            .children("Reconnect"),
        ),
    );

export const ModelDisconnected = <M>(
  h: Html.H<M>,
  options: { readonly provider: typeof ModelProvider.Type; readonly reconnect: M },
) =>
  Disconnected(h, {
    key: "model-disconnected",
    mark: Logo(
      h,
      options.provider === "claude_plan" || options.provider === "anthropic_api"
        ? "anthropic"
        : "openai",
    ),
    name: connectionNames[options.provider],
    meaning: "Lumkin can't reply anywhere until you reconnect.",
    pressed: options.reconnect,
  });

export const TelegramDisconnected = <M>(
  h: Html.H<M>,
  options: {
    readonly username: string;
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
          reconnecting: options.username,
        },
        onEmit: { Cancelled: () => options.cancel },
      })
    : Disconnected(h, {
        key: "telegram-disconnected",
        mark: TelegramMark(h),
        name: `@${options.username}`,
        meaning:
          "Your Telegram messages won't reach Lumkin until you reconnect, and Lumkin can't reply there.",
        pressed: options.reconnect,
      });
