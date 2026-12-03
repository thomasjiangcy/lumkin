import type { Html } from "@effect/ui/html";

type Drawing = {
  size: number;
  outer: string;
  heart: string;
  eyes?: string;
  sway?: { outer: [string, string]; heart: [string, string] };
};

/** Lumkin's mark, on a 24-unit square, for 24 pixels and up: the flame, its heart a smaller copy set low, and two eyes. */
export const flame: Drawing = {
  size: 24,
  outer:
    "M5.4 17A6.6 5.6 0 0 0 18.6 17C18.6 13 16.4 10.9 15.8 7.4C15.5 5.4 15.9 3.4 17.1 1.6C13.4 3 11.5 5.9 11 9.3C10.5 7.7 9.4 6.3 7.7 5.3C8.5 9.9 5.4 12.2 5.4 17Z",
  heart:
    "M8.04 18.2A3.96 3.36 0 0 0 15.96 18.2C15.96 15.8 14.64 14.54 14.28 12.44C14.1 11.24 14.34 10.04 15.06 8.96C12.84 9.8 11.7 11.54 11.4 13.58C11.1 12.62 10.44 11.78 9.42 11.18C9.9 13.94 8.04 15.32 8.04 18.2Z",
  eyes: "M9.65 18a.55 .88 0 1 0 1.1 0a.55 .88 0 1 0-1.1 0ZM13.25 18a.55 .88 0 1 0 1.1 0a.55 .88 0 1 0-1.1 0Z",
  sway: {
    outer: [
      "M5.4 17A6.6 5.6 0 0 0 18.6 17C18.6 13 16.4 10.9 15.8 7.4C15.5 5.4 15.3 3.6 16.2 1.9C12.9 3.3 11.5 5.9 11 9.3C10.5 7.7 9 6.5 7.1 5.6C8.1 10 5.4 12.2 5.4 17Z",
      "M5.4 17A6.6 5.6 0 0 0 18.6 17C18.6 13 16.4 10.9 15.8 7.4C15.5 5.4 16.3 3.3 17.7 1.4C13.8 2.8 11.5 5.9 11 9.3C10.5 7.7 9.7 6.1 8.1 5C8.7 9.8 5.4 12.2 5.4 17Z",
    ],
    heart: [
      "M8.04 18.2A3.96 3.36 0 0 0 15.96 18.2C15.96 15.8 14.64 14.54 14.28 12.44C14.1 11.24 13.98 10.16 14.52 9.14C12.54 9.98 11.7 11.54 11.4 13.58C11.1 12.62 10.2 11.9 9.06 11.36C9.66 14 8.04 15.32 8.04 18.2Z",
      "M8.04 18.2A3.96 3.36 0 0 0 15.96 18.2C15.96 15.8 14.64 14.54 14.28 12.44C14.1 11.24 14.58 9.98 15.42 8.84C13.08 9.68 11.7 11.54 11.4 13.58C11.1 12.62 10.62 11.66 9.66 11C10.02 13.88 8.04 15.32 8.04 18.2Z",
    ],
  },
};

/** The mark drawn for under 24 pixels, such as a browser tab or beside the name: a simpler flame, and no eyes. */
export const smallFlame: Drawing = {
  size: 16,
  outer:
    "M3.5 11.2A4.5 3.9 0 0 0 12.5 11.2C12.5 8.4 11 7 10.8 4.6C10.7 3.5 10.9 2.3 11.6 1.2C9.1 2.1 7.9 3.9 7.6 6.1C7.2 5.1 6.5 4.2 5.4 3.6C5.9 6.8 3.5 8 3.5 11.2Z",
  heart:
    "M5.48 11.82A2.52 2.28 0 0 0 10.52 11.82C10.52 9.9 9.56 8.94 9.56 7.02C7.64 7.98 5.48 9.18 5.48 11.82Z",
};

/** The shapes a path sways between while Lumkin works, for the stylesheet's `flame-sway`. */
const sway = (rest: string, [left, right]: [string, string] = [rest, rest]) => ({
  "--rest": `path("${rest}")`,
  "--left": `path("${left}")`,
  "--right": `path("${right}")`,
});

export const Flame = <M>(h: Html.H<M>, drawing: Drawing = flame) =>
  h.svg
    .class("flame")
    .attrs({ viewBox: `0 0 ${drawing.size} ${drawing.size}`, "aria-hidden": "true" })
    .children(
      h.path
        .class("outer")
        .attr("d", drawing.outer)
        .style(sway(drawing.outer, drawing.sway?.outer)),
      h.path
        .class("heart")
        .attr("d", drawing.heart)
        .style(sway(drawing.heart, drawing.sway?.heart)),
      drawing.eyes !== undefined && h.path.class("eyes").attr("d", drawing.eyes),
    );
