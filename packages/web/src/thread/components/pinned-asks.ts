import {
  AppWindow,
  Archive,
  AudioLines,
  Bell,
  ChevronRight,
  Globe,
  HardDrive,
  Image,
  KeyRound,
  MonitorSmartphone,
  PcCase,
  UserPlus,
} from "lucide";
import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";

import type { Ask } from "@lumkin/api";
import type { NewSignIn } from "@lumkin/api/login.ts";
import type { ReleaseNotice } from "@lumkin/api/releases.ts";
import { titleFor } from "#domain/asks.ts";
import type { ThreadId } from "#queries/read-thread.ts";
import { Flame } from "#components/flame.ts";
import { Icon } from "#components/icons.ts";
import { GoogleMark, TelegramMark, WhatsAppMark } from "#components/logos.ts";
import { AskCard } from "./ask-card.ts";
import type { Clock } from "./clock.ts";
import { markFor } from "./confirm-ask.ts";
import { deviceIcon, newSignInTitle } from "./devices.ts";
import { NewSignInAsk } from "./new-sign-in-ask.ts";
import { ReleaseAsk, releaseTitle } from "./release-ask.ts";
import { words } from "#words.ts";

const markOf = <M>(h: Html.H<M>, ask: typeof Ask.Type) => {
  switch (ask.kind) {
    case "model":
    case "models":
      return Flame(h);
    case "images":
      return Icon(h, Image);
    case "search":
      return Icon(h, Globe);
    case "browser":
    case "hand-over":
      return Icon(h, AppWindow);
    case "google":
    case "permission":
    case "google-drive":
      return GoogleMark(h);
    case "telegram":
    case "large-files":
      return TelegramMark(h);
    case "whatsapp":
      return WhatsAppMark(h);
    case "transcription":
      return Icon(h, AudioLines);
    case "files":
      return Icon(h, HardDrive);
    case "backups":
      return Icon(h, Archive);
    case "notifications":
      return Icon(h, Bell);
    case "machine":
      return Icon(h, PcCase);
    case "ios":
    case "sign-ins":
      return Icon(h, MonitorSmartphone);
    case "invite":
      return Icon(h, UserPlus);
    case "credentials":
      return Icon(h, KeyRound);
    case "switch-model":
    case "disconnect":
    case "share":
      return markFor(h, ask);
  }
};

export const inDrawer = (ask: typeof Ask.Type) =>
  ask.kind === "google" ||
  ask.kind === "model" ||
  ask.kind === "models" ||
  ask.kind === "images" ||
  ask.kind === "transcription" ||
  ask.kind === "files" ||
  ask.kind === "backups";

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

const Release = <M>(
  h: Html.H<M>,
  release: typeof ReleaseNotice.Type,
  expanded: string | null,
  toggle: (key: string) => M,
) => {
  const { version, step } = release;
  const key = "release";
  const title = releaseTitle(step);

  return step === "updating"
    ? h.div
        .key(key)
        .class("pinned-ask", "working")
        .children(
          h.div
            .class("pinned-head", "still")
            .attr("role", "status")
            .children(
              h.span.class("ask-mark").children(Flame(h)),
              h.span.class("pinned-title").children(title),
            ),
        )
    : Row(h, { key, mark: Flame(h), title, open: expanded === key, press: toggle(key) }, () =>
        ReleaseAsk(h, { key: `release-${version}-${step}`, props: release }),
      );
};

export const PinnedAsks = <M>(
  h: Html.H<M>,
  options: {
    readonly asks: ReadonlyArray<typeof Ask.Type>;
    readonly newSignIns: ReadonlyArray<typeof NewSignIn.Type>;
    readonly release: typeof ReleaseNotice.Type | null;
    readonly expanded: string | null;
    readonly toggle: (key: string) => M;
    readonly openDrawer: (ask: typeof Ask.Type) => M;
    readonly thread: typeof ThreadId.Type;
    readonly origin: string;
    readonly clock: Clock;
  },
) =>
  (options.asks.length + options.newSignIns.length > 0 || options.release !== null) &&
  h.div
    .key("pinned-asks")
    .class("pinned-asks", "paper")
    .attrs({ role: "region", "aria-label": words.cardsWaiting })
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
            mark: markOf(h, ask),
            title: titleFor(ask),
            open: drawn ? "drawer" : options.expanded === key,
            press: drawn ? options.openDrawer(ask) : options.toggle(key),
          },
          () => AskCard(h, { ask, thread: options.thread, origin: options.origin }),
        );
      }),
      options.release !== null && Release(h, options.release, options.expanded, options.toggle),
    );
