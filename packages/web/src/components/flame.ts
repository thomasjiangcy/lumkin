import type { Html } from "@effect/ui/html";

import type { Worn } from "@lumkin/api/appearance.ts";
import { clothesSpace, flameBody, flameEyes } from "@lumkin/api/flame.ts";

type Drawing = {
  size: number;
  outer: string;
  heart: string;
  eyes?: string;
  sway?: { outer: [string, string]; heart: [string, string] };
};

export const flame: Drawing = {
  size: 24,
  outer: flameBody,
  heart:
    "M8.04 18.2A3.96 3.36 0 0 0 15.96 18.2C15.96 15.8 14.64 14.54 14.28 12.44C14.1 11.24 14.34 10.04 15.06 8.96C12.84 9.8 11.7 11.54 11.4 13.58C11.1 12.62 10.44 11.78 9.42 11.18C9.9 13.94 8.04 15.32 8.04 18.2Z",
  eyes: flameEyes,
  sway: {
    outer: [
      "M5.4 17A6.6 5.6 0 0 0 18.6 17C18.6 13 16.4 10.9 15.8 7.4C15.5 5.4 14.4 3.9 14.85 2.35C12.15 3.75 11.5 5.9 11 9.3C10.5 7.7 8.4 6.8 6.2 6.05C7.5 10.15 5.4 12.2 5.4 17Z",
      "M5.4 17A6.6 5.6 0 0 0 18.6 17C18.6 13 16.4 10.9 15.8 7.4C15.5 5.4 16.9 3.15 18.6 1.1C14.4 2.5 11.5 5.9 11 9.3C10.5 7.7 10.15 5.8 8.7 4.55C9 9.65 5.4 12.2 5.4 17Z",
    ],
    heart: [
      "M8.04 18.2A3.96 3.36 0 0 0 15.96 18.2C15.96 15.8 14.64 14.54 14.28 12.44C14.1 11.24 13.44 10.34 13.71 9.41C12.09 10.25 11.7 11.54 11.4 13.58C11.1 12.62 9.84 12.08 8.52 11.63C9.3 14.09 8.04 15.32 8.04 18.2Z",
      "M8.04 18.2A3.96 3.36 0 0 0 15.96 18.2C15.96 15.8 14.64 14.54 14.28 12.44C14.1 11.24 14.94 9.89 15.96 8.66C13.44 9.5 11.7 11.54 11.4 13.58C11.1 12.62 10.89 11.48 10.02 10.73C10.2 13.79 8.04 15.32 8.04 18.2Z",
    ],
  },
};

export const smallFlame: Drawing = {
  size: 16,
  outer:
    "M3.5 11.2A4.5 3.9 0 0 0 12.5 11.2C12.5 8.4 11 7 10.8 4.6C10.7 3.5 10.9 2.3 11.6 1.2C9.1 2.1 7.9 3.9 7.6 6.1C7.2 5.1 6.5 4.2 5.4 3.6C5.9 6.8 3.5 8 3.5 11.2Z",
  heart:
    "M5.48 11.82A2.52 2.28 0 0 0 10.52 11.82C10.52 9.9 9.56 8.94 9.56 7.02C7.64 7.98 5.48 9.18 5.48 11.82Z",
};

export const swaying = (rest: string, [left, right]: [string, string] = [rest, rest]) => ({
  "--rest": `path("${rest}")`,
  "--left": `path("${left}")`,
  "--right": `path("${right}")`,
});

const Clothes = <M>(h: Html.H<M>, layer: keyof Worn, worn: Worn | null) => {
  const hash = worn?.[layer] ?? null;

  return (
    hash !== null &&
    h.image
      .key(layer)
      .class("clothes")
      .attrs({
        href: `/files/${hash}`,
        x: String(clothesSpace.from),
        y: String(clothesSpace.from),
        width: String(clothesSpace.size),
        height: String(clothesSpace.size),
      })
  );
};

export const DressedFlame = <M>(h: Html.H<M>, worn: Worn | null) =>
  h.svg
    .class("flame")
    .attrs({ viewBox: `0 0 ${flame.size} ${flame.size}`, "aria-hidden": "true" })
    .children(
      Clothes(h, "behind", worn),
      h.path.class("outer").attr("d", flame.outer).style(swaying(flame.outer, flame.sway?.outer)),
      h.path.class("heart").attr("d", flame.heart).style(swaying(flame.heart, flame.sway?.heart)),
      worn !== null &&
        worn.markings !== null &&
        h.g
          .key("skin")
          .children(
            h.clipPath
              .attr("id", "flame-body")
              .children(
                h.path
                  .class("outer")
                  .attr("d", flame.outer)
                  .style(swaying(flame.outer, flame.sway?.outer)),
              ),
            h.g.attr("clip-path", "url(#flame-body)").children(Clothes(h, "markings", worn)),
          ),
      flame.eyes !== undefined && h.path.class("eyes").attr("d", flame.eyes),
      Clothes(h, "front", worn),
    );

const shutEyes = "M9.4 17.9q.8 .7 1.6 0M13 17.9q.8 .7 1.6 0";

export const Flame = <M>(h: Html.H<M>, drawing: Drawing = flame, eyes: "open" | "shut" = "open") =>
  h.svg
    .class("flame")
    .attrs({ viewBox: `0 0 ${drawing.size} ${drawing.size}`, "aria-hidden": "true" })
    .children(
      h.path
        .class("outer")
        .attr("d", drawing.outer)
        .style(swaying(drawing.outer, drawing.sway?.outer)),
      h.path
        .class("heart")
        .attr("d", drawing.heart)
        .style(swaying(drawing.heart, drawing.sway?.heart)),
      drawing.eyes !== undefined &&
        (eyes === "open"
          ? h.path.key("eyes").class("eyes").attr("d", drawing.eyes)
          : h.path.key("shut").class("eyes", "shut").attr("d", shutEyes)),
    );
