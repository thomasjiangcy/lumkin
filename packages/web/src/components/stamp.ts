import type { Html } from "@effect/ui/html";

import { Flame } from "./flame.ts";

export const Stamp = <M>(h: Html.H<M>) =>
  h.svg
    .class("stamp")
    .attrs({ viewBox: "0 0 50 56", "aria-hidden": "true" })
    .children(
      h.rect.class("stamp-edge").attrs({ width: "50", height: "56" }),
      h.rect.class("stamp-holes").attrs({ width: "50", height: "56" }),
      h.rect
        .class("stamp-face")
        .attrs({ x: "6.5", y: "6.5", width: "37", height: "43", rx: "1.5" }),
      h.g
        .attr("transform", "translate(8.6 9.6)")
        .children(Flame(h).attrs({ width: "32.6", height: "32.6" })),
      h.g
        .class("postmark")
        .attr("transform", "rotate(-9 14 40)")
        .children(
          h.circle.attrs({ cx: "8", cy: "42", r: "13" }),
          h.circle.attrs({ cx: "8", cy: "42", r: "8.5" }),
          h.path.attr("d", "M23 35q4-3 8 0t8 0 8 0M23 41q4-3 8 0t8 0 8 0M23 47q4-3 8 0t8 0 8 0"),
        ),
    );
