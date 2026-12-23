import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import { TelegramMark } from "#components/logos.ts";
import { problemTitle } from "#domain/problems.ts";
import { AskFlag, AskHead } from "./ask.ts";
import { TelegramAsk } from "./telegram-ask.ts";

export const Disconnected = <M>(
  h: Html.H<M>,
  card: {
    readonly key: string;
    readonly mark: View.Content<M, never>;
    readonly title: string;
    readonly meaning: string;
    readonly reconnect: M | null;
    readonly flag?: string | null;
    readonly disabled?: boolean;
    readonly others?: ReadonlyArray<View.Content<M, never>>;
  },
) =>
  h.div
    .key(card.key)
    .class("ask", "paper", "disconnected")
    .attrs({ role: "alert", "aria-labelledby": `${card.key}-title` })
    .children(
      AskHead(
        h,
        {
          id: `${card.key}-title`,
          mark: card.mark,
          badge: h.span.class("ask-badge").attr("aria-hidden", "true").children("!"),
          title: card.title,
        },
        h.p.class("ask-facts").children(card.meaning),
        AskFlag(h, card.flag ?? null),
      ),
      (card.reconnect !== null || card.others !== undefined) &&
        h.div.class("ask-actions").children(
          ...(card.others ?? []),
          card.reconnect !== null &&
            h.button
              .class("button", "primary")
              .attr("type", "button")
              .disabled(card.disabled ?? false)
              .on("click", card.reconnect)
              .children("Reconnect"),
        ),
    );

export const TelegramDisconnected = <M>(
  h: Html.H<M>,
  options: {
    readonly username: string;
    readonly reconnecting: boolean;
    readonly reconnect: M | null;
    readonly cancel: M;
  },
) =>
  options.reconnecting
    ? TelegramAsk(h, {
        key: "telegram-reconnect",
        props: {
          id: "telegram-reconnect",
          thread: "main",
          toolCallId: null,
          reconnecting: options.username,
        },
        onEmit: { Cancelled: () => options.cancel },
      })
    : Disconnected(h, {
        key: "telegram-disconnected",
        mark: TelegramMark(h),
        title: problemTitle({ kind: "telegram", account: options.username }),
        meaning:
          options.reconnect === null
            ? "Your Telegram messages won't reach Lumkin until whoever runs it reconnects the bot."
            : "Your Telegram messages won't reach Lumkin until you reconnect, and Lumkin can't reply there.",
        reconnect: options.reconnect,
      });
