import { expect, it } from "@effect/vitest";

import { NookScene } from "@lumkin/api/nooks.ts";
import { isThing, movesIn, playOf } from "./nook-art.ts";

it.each(NookScene.literals)("starts and ends %s in the same place, so it can repeat", (scene) => {
  for (const { move, turn, scale, shown } of movesIn(scene)) {
    for (const track of [move, turn, shown]) {
      const times = track?.map(([at]) => at) ?? [0, 1];

      expect(times).toEqual(times.toSorted((a, b) => a - b));
      expect([times.at(0), times.at(-1)]).toEqual([0, 1]);
      expect(track?.at(-1)?.slice(1)).toEqual(track?.at(0)?.slice(1));
    }
    expect([scale?.at(0)?.[0] ?? 0, scale?.at(-1)?.[0] ?? 1]).toEqual([0, 1]);
  }
});

it.each(NookScene.literals)("starts %s as its picture, so nothing jumps", (scene) => {
  const still = { move: [0, 0, 0], turn: [0, 0], scale: [0, 1, 1], shown: [0, 1] };

  for (const layer of playOf(scene).layers) {
    if (isThing(layer) && layer.onlyPlaying === true) {
      expect(layer.moves?.shown?.at(0)).toEqual([0, 0]);
      continue;
    }
    for (const moves of isThing(layer) ? [layer.moves] : [layer.moves, layer.eyes]) {
      expect({
        move: moves?.move?.at(0) ?? still.move,
        turn: moves?.turn?.at(0) ?? still.turn,
        scale: moves?.scale?.at(0) ?? still.scale,
        shown: moves?.shown?.at(0) ?? still.shown,
      }).toEqual(still);
    }
  }
});
