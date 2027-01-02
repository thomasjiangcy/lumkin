import { expect, it } from "@effect/vitest";

import { atRest, poseAt } from "./flame-pose.ts";

const sway = 2.4;
const everyFrame = Array.from({ length: atRest.repeats * 30 }, (_, frame) => frame / 30);

it("keeps moving, without a jump, all the way round", () => {
  const resting = { working: 0, watching: 0, sway };

  for (const time of everyFrame) {
    const now = poseAt(time, resting);
    const next = poseAt(time + 1 / 30, resting);

    expect(now).not.toEqual(next);
    expect(Math.abs(now.lean - next.lean)).toBeLessThan(0.03);
    expect(Math.abs(now.gaze.x - next.gaze.x)).toBeLessThan(0.2);
  }
});

it("looks down at what you type, and up to think, whatever it was glancing at", () => {
  for (const time of everyFrame) {
    expect(poseAt(time, { working: 0, watching: 1, sway }).gaze.y).toBeCloseTo(0.8);
    expect(poseAt(time, { working: 1, watching: 1, sway }).gaze.y).toBeCloseTo(-0.75);
  }
});
