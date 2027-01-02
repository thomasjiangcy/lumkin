import { X } from "lucide";
import type { Html } from "@effect/ui/html";

import type { Ask } from "@lumkin/api";
import type { ThreadId } from "#queries/read-thread.ts";
import { Icon } from "#components/icons.ts";
import { AskCard } from "./ask-card.ts";
import { titleFor } from "#domain/asks.ts";
import { SlidesToFit } from "./slides-to-fit.ts";
import { words } from "#words.ts";

export const SetupDrawer = <M>(
  h: Html.H<M>,
  options: {
    readonly ask: typeof Ask.Type;
    readonly open: boolean;
    readonly atOnce: boolean;
    readonly close: M;
    readonly closeAtOnce: M;
    readonly thread: typeof ThreadId.Type;
    readonly origin: string;
  },
) =>
  h.dialog
    .key("setup-drawer")
    .class("setup-drawer", options.atOnce && "at-once")
    .attr("aria-label", titleFor(options.ask))
    .modal(options.open)
    .on("cancel", options.closeAtOnce)
    .children(
      h.div.class("drawer-scrim").on("click", options.close),
      h.div
        .class("drawer", "sheet")
        .onMount(SlidesToFit())
        .children(
          h.div.class("drawer-handle"),
          h.button
            .class("button", "quiet", "drawer-close")
            .attrs({ type: "button", "aria-label": words.buttonsClose })
            .on("click", options.close)
            .children(Icon(h, X)),
          AskCard(h, { ask: options.ask, thread: options.thread, origin: options.origin }),
        ),
    );
