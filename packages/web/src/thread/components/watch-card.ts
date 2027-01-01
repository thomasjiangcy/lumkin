import type { Html } from "@effect/ui/html";
import { AppWindow } from "lucide";

import { Icon } from "#components/icons.ts";
import { siteOf } from "#domain/sites.ts";
import type { ThreadId } from "#queries/read-thread.ts";
import { words } from "#words.ts";

export const WatchCard = <M>(
  h: Html.H<M>,
  {
    address,
    taken,
    working,
    thread,
  }: {
    readonly address: string;
    readonly taken: boolean;
    readonly working: boolean;
    readonly thread: typeof ThreadId.Type;
  },
) => {
  const site = siteOf(address) ?? address;

  return h.div.class("ask", "paper", "watch").children(
    h.div.class("ask-head").children(
      h.span.class("ask-mark").children(Icon(h, AppWindow)),
      h.div
        .class("ask-words")
        .children(
          h.p
            .class("ask-title")
            .children(
              taken
                ? words.liveYours
                : working
                  ? words.threadBrowsing({ site })
                  : words.threadSiteOpen({ site }),
            ),
        ),
      h.a
        .class("button")
        .attr("href", `/live/${thread}`)
        .children(taken ? words.threadSiteReturn : words.threadWatch),
    ),
  );
};
