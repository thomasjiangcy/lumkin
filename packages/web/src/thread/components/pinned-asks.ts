import {
  AudioLines,
  ChevronRight,
  MonitorSmartphone,
  PcCase,
  TabletSmartphone,
  UserPlus,
} from "lucide";
import type { Html } from "@effect/ui/html";

import type { Ask } from "@lumkin/api";
import type { ThreadId } from "#queries/read-thread.ts";
import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark, ParallelMark, TelegramMark } from "#components/logos.ts";
import { AskCard } from "./ask-card.ts";
import { markFor, wordsFor } from "./confirm-ask.ts";

export const headFor = <M>(h: Html.H<M>, ask: typeof Ask.Type) => {
  switch (ask.kind) {
    case "model":
      return { mark: Flame(h), title: "Connect a model to think with" };
    case "search":
      return { mark: ParallelMark(h), title: "Turn on web search" };
    case "google":
      return { mark: GoogleMark(h), title: "Connect Google" };
    case "telegram":
      return { mark: TelegramMark(h), title: "Connect Telegram" };
    case "transcription":
      return { mark: Icon(h, AudioLines), title: "Let Lumkin transcribe audio" };
    case "machine":
      return { mark: Icon(h, PcCase), title: "Add a machine" };
    case "ios":
      return { mark: Icon(h, TabletSmartphone), title: "Connect the Lumkin app" };
    case "sign-ins":
      return { mark: Icon(h, MonitorSmartphone), title: "Where you're signed in" };
    case "invite":
      return { mark: Icon(h, UserPlus), title: `Invite ${ask.name}` };
    case "switch-model":
    case "disconnect":
      return { mark: markFor(h, ask), title: wordsFor(ask).title };
  }
};

export const inDrawer = (ask: typeof Ask.Type) =>
  ask.kind === "google" || ask.kind === "model" || ask.kind === "transcription";

export const PinnedAsks = <M>(
  h: Html.H<M>,
  options: {
    readonly asks: ReadonlyArray<typeof Ask.Type>;
    readonly expanded: string | null;
    readonly toggle: (key: string) => M;
    readonly openDrawer: (ask: typeof Ask.Type) => M;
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
      options.asks.map((ask) => {
        const key = `ask-${ask.toolCallId}`;
        const { mark, title } = headFor(h, ask);
        const drawn = inDrawer(ask);
        const open = !drawn && options.expanded === key;

        return h.div
          .key(key)
          .class("pinned-ask", open && "open")
          .children(
            h.button
              .class("pinned-head")
              .attrs(
                drawn
                  ? { type: "button", "aria-haspopup": "dialog" }
                  : { type: "button", "aria-expanded": String(open) },
              )
              .on("click", drawn ? options.openDrawer(ask) : options.toggle(key))
              .children(
                h.span.class("ask-mark").children(mark),
                h.span.class("pinned-title").children(title),
                h.span.class("pinned-chevron").children(Icon(h, ChevronRight)),
              ),
            open &&
              h.div
                .class("pinned-card")
                .children(AskCard(h, { ask, thread: options.thread, origin: options.origin })),
          );
      }),
    );
