import type { Html } from "@effect/ui/html";

import { TelegramAsk, TelegramMark } from "./telegram-ask.ts";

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
    : h.div
        .key("telegram-disconnected")
        .class("ask", "paper", "disconnected")
        .attrs({ role: "alert", "aria-labelledby": "telegram-disconnected-title" })
        .children(
          h.div
            .class("disconnected-head")
            .children(
              h.span
                .class("disconnected-mark")
                .children(
                  TelegramMark(h),
                  h.span.class("disconnected-badge").attr("aria-hidden", "true").children("!"),
                ),
              h.div
                .class("disconnected-words")
                .children(
                  h.p
                    .class("ask-title")
                    .attr("id", "telegram-disconnected-title")
                    .children("Your Telegram bot is disconnected"),
                  h.p
                    .class("ask-facts")
                    .children(
                      "Telegram stopped accepting ",
                      h.span.class("handle").children(`@${options.bot}`),
                      "'s token. Until you connect it again, your messages there don't reach Lumkin, and its replies can't go out.",
                    ),
                ),
            ),
          h.div
            .class("ask-actions")
            .children(
              h.button
                .class("button", "primary")
                .attr("type", "button")
                .on("click", options.reconnect)
                .children("Connect it again"),
            ),
        );
