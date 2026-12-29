import { Component, Mount } from "@effect/ui";
import { Effect, Schema } from "effect";

import { movesIn, playOf, type Moves } from "./nook-art.ts";

const keyframes = ({ move, turn, scale, shown }: Moves) => [
  move?.map(([offset, x, y]) => ({ offset, translate: `${x}px ${y}px` })),
  turn?.map(([offset, degrees]) => ({ offset, rotate: `${degrees}deg` })),
  scale?.map(([offset, wide, tall]) => ({ offset, scale: `${wide} ${tall}` })),
  shown?.map(([offset, opacity]) => ({ offset, opacity })),
];

export const PlayNook = Mount.make(
  "PlayNook",
  { args: { scene: Schema.String } },
  (picture: SVGSVGElement, { scene }) =>
    Effect.sync(() => {
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return Component.noop;
      }
      const style = getComputedStyle(picture);
      const easing = style.getPropertyValue("--ease-sway");
      const delay = Number.parseFloat(style.getPropertyValue("--time-wait"));
      const duration = playOf(scene).seconds * 1000;
      const layers = picture.querySelectorAll<SVGGElement>("[data-moves]");

      movesIn(scene).forEach((moves, index) => {
        const layer = layers[index];
        const [x, y] = moves.about ?? [0, 0];

        layer?.style.setProperty("transform-origin", `${x}px ${y}px`);
        for (const frames of keyframes(moves).filter((frames) => frames !== undefined)) {
          layer?.animate(
            frames.map((frame) => ({ ...frame, easing })),
            {
              delay,
              duration,
              iterations: Number.POSITIVE_INFINITY,
            },
          );
        }
      });

      return Component.noop;
    }),
);
