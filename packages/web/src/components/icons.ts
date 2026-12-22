import type { Html } from "@effect/ui/html";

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

export const Copy = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" }).children(
    h.rect.attrs({
      x: "5.5",
      y: "5.5",
      width: "8",
      height: "8",
      rx: "1.5",
      stroke: "currentColor",
      "stroke-width": "1.4",
    }),
    h.path.attrs({
      d: "M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5",
      stroke: "currentColor",
      "stroke-width": "1.4",
    }),
  );

export const Computer = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M6 5.5h12a1 1 0 0 1 1 1v8.5H5V6.5a1 1 0 0 1 1-1ZM3 18.5h18",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }),
  );
