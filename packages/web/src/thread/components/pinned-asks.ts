import {
  AudioLines,
  ChevronRight,
  HardDrive,
  MonitorSmartphone,
  PcCase,
  TabletSmartphone,
  UserPlus,
} from "lucide";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { Ask } from "@lumkin/api";
import type { NewSignIn } from "@lumkin/api/login.ts";
import type { ThreadId } from "#queries/read-thread.ts";
import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark, ParallelMark, TelegramMark } from "#components/logos.ts";
import { AskCard } from "./ask-card.ts";
import type { Clock } from "./clock.ts";
import { markFor, wordsFor } from "./confirm-ask.ts";
import { deviceIcon, newSignInTitle } from "./devices.ts";
import { NewSignInAsk } from "./new-sign-in-ask.ts";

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
    case "large-files":
      return { mark: TelegramMark(h), title: "Download big files from Telegram" };
    case "transcription":
      return { mark: Icon(h, AudioLines), title: "Let Lumkin transcribe audio" };
    case "files":
      return { mark: Icon(h, HardDrive), title: "Where files are kept" };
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
  ask.kind === "google" ||
  ask.kind === "model" ||
  ask.kind === "transcription" ||
  ask.kind === "files";

const Row = <M, R>(
  h: Html.H<M>,
  options: {
    readonly key: string;
    readonly mark: View.Children<M, never>[number];
    readonly title: string;
    readonly open: boolean | "drawer";
    readonly press: M;
  },
  card: () => View.Children<M, R>[number],
) =>
  h.div
    .key(options.key)
    .class("pinned-ask", options.open === true && "open")
    .children(
      h.button
        .class("pinned-head")
        .attrs(
          options.open === "drawer"
            ? { type: "button", "aria-haspopup": "dialog" }
            : { type: "button", "aria-expanded": String(options.open) },
        )
        .on("click", options.press)
        .children(
          h.span.class("ask-mark").children(options.mark),
          h.span.class("pinned-title").children(options.title),
          h.span.class("pinned-chevron").children(Icon(h, ChevronRight)),
        ),
      options.open === true && h.div.class("pinned-card").children(card()),
    );

export const PinnedAsks = <M>(
  h: Html.H<M>,
  options: {
    readonly asks: ReadonlyArray<typeof Ask.Type>;
    readonly newSignIns: ReadonlyArray<typeof NewSignIn.Type>;
    readonly expanded: string | null;
    readonly toggle: (key: string) => M;
    readonly openDrawer: (ask: typeof Ask.Type) => M;
    readonly thread: typeof ThreadId.Type;
    readonly origin: string;
    readonly clock: Clock;
  },
) =>
  options.asks.length + options.newSignIns.length > 0 &&
  h.div
    .key("pinned-asks")
    .class("pinned-asks", "paper")
    .attrs({ role: "region", "aria-label": "Waiting for you" })
    .children(
      ...options.newSignIns.map(({ id, device, signedInAt }) => {
        const key = `new-sign-in-${id}`;
        const { now, timeZone } = options.clock;

        return Row(
          h,
          {
            key,
            mark: Icon(h, deviceIcon(device)),
            title: newSignInTitle(device),
            open: options.expanded === key,
            press: options.toggle(key),
          },
          () => NewSignInAsk(h, { key, props: { id, device, signedInAt, now, timeZone } }),
        );
      }),
      ...options.asks.map((ask) => {
        const key = `ask-${ask.toolCallId}`;
        const drawn = inDrawer(ask);

        return Row(
          h,
          {
            key,
            ...headFor(h, ask),
            open: drawn ? "drawer" : options.expanded === key,
            press: drawn ? options.openDrawer(ask) : options.toggle(key),
          },
          () => AskCard(h, { ask, thread: options.thread, origin: options.origin }),
        );
      }),
    );
