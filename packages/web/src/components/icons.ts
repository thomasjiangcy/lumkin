import type { Html } from "@effect/ui/html";

/** Beside a link that opens another site. */
export const External = <M>(h: Html.H<M>) =>
  h.svg
    .class("external")
    .attrs({ viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M6 4h6v6M12 4l-7.5 7.5",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );
