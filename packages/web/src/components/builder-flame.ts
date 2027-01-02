import type { Html } from "@effect/ui/html";

import { flame, swaying } from "./flame.ts";

export const BuilderFlame = <M>(h: Html.H<M>) =>
  h.svg
    .class("flame")
    .attrs({ viewBox: `0 0 ${flame.size} ${flame.size}`, "aria-hidden": "true" })
    .children(
      h.path.class("outer").attr("d", flame.outer).style(swaying(flame.outer, flame.sway?.outer)),
      h.path.class("heart").attr("d", flame.heart).style(swaying(flame.heart, flame.sway?.heart)),
      h.path.class("eyes").attr("d", flame.eyes ?? ""),
      h.g
        .class("goggles")
        .children(
          h.path.attr("d", "M6.1 18.1Q12 16.7 17.9 18.1"),
          h.circle.attrs({ cx: "10.1", cy: "17.9", r: "1.75" }),
          h.circle.attrs({ cx: "13.9", cy: "17.9", r: "1.75" }),
        ),
    );
