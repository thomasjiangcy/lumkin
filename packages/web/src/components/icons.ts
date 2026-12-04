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

/** An arrow along `d`, such as back, forward, up or down. */
export const Arrow = <M>(h: Html.H<M>, d: string) =>
  h.svg
    .attrs({ width: "16", height: "16", viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d,
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    );

/** Beside something that's done, such as a connection. */
export const Check = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M3.5 8.5l3 3 6-7",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
