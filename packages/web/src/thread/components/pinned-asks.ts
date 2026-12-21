import type { Html } from "@effect/ui/html";

import type { AskItem } from "#domain/thread.ts";
import type { ThreadId } from "#queries/read-thread.ts";
import { Flame } from "#components/flame.ts";
import { Arrow } from "#components/icons.ts";
import { GoogleMark, ParallelMark, TelegramMark } from "#components/logos.ts";
import { AskCard } from "./ask-card.ts";
import { markFor, wordsFor } from "./confirm-ask.ts";

const headFor = <M>(h: Html.H<M>, { ask }: AskItem) => {
  switch (ask.kind) {
    case "model":
      return { mark: Flame(h), title: "Connect a model to think with" };
    case "search":
      return { mark: ParallelMark(h), title: "Turn on web search" };
    case "google":
      return { mark: GoogleMark(h), title: "Connect Google" };
    case "telegram":
      return { mark: TelegramMark(h), title: "Connect Telegram" };
    case "switch-model":
    case "disconnect":
      return { mark: markFor(h, ask), title: wordsFor(ask).title };
  }
};

export const PinnedAsks = <M>(
  h: Html.H<M>,
  options: {
    readonly asks: ReadonlyArray<AskItem>;
    readonly expanded: string | null;
    readonly toggle: (key: string) => M;
    readonly thread: typeof ThreadId.Type;
    readonly origin: string;
  },
) =>
  options.asks.length > 0 &&
  h.div
    .key("pinned-asks")
    .class("pinned-asks", "paper")
    .attrs({ role: "region", "aria-label": "Waiting for you" })
    .children(
      options.asks.map((item) => {
        const { mark, title } = headFor(h, item);
        const open = options.expanded === item.key;

        return h.div
          .key(item.key)
          .class("pinned-ask", open && "open")
          .children(
            h.button
              .class("pinned-head")
              .attrs({ type: "button", "aria-expanded": String(open) })
              .on("click", options.toggle(item.key))
              .children(
                h.span.class("ask-mark").children(mark),
                h.span.class("pinned-title").children(title),
                h.span.class("pinned-chevron").children(Arrow(h, "M6 4l4 4-4 4")),
              ),
            open &&
              h.div
                .class("pinned-card")
                .children(AskCard(h, { item, thread: options.thread, origin: options.origin })),
          );
      }),
    );
