import type { Html } from "@effect/ui/html";

export const DayPage = <M>(
  h: Html.H<M>,
  { weekday, day }: { readonly weekday: string; readonly day: string },
) =>
  h.svg
    .class("day-page")
    .attrs({ viewBox: "0 0 50 56", "aria-hidden": "true" })
    .children(
      h.rect.class("day-paper").attrs({ width: "50", height: "56", rx: "9" }),
      h.path.class("day-top").attr("d", "M0 17V9a9 9 0 0 1 9-9h32a9 9 0 0 1 9 9v8Z"),
      h.rect.class("day-edge").attrs({ x: "0.5", y: "0.5", width: "49", height: "55", rx: "8.5" }),
      h.svgText
        .class("day-weekday")
        .attrs({ x: "25", y: "12.7", "font-size": "11.5" })
        .children(weekday),
      h.svgText.class("day-number").attrs({ x: "25", y: "47", "font-size": "37" }).children(day),
      h.g
        .class("day-tick")
        .children(
          h.circle.attrs({ cx: "44", cy: "50", r: "9" }),
          h.path.attr("d", "m40 50 3 3 5-6"),
        ),
    );
