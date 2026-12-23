import { expect, it } from "@effect/vitest";

import { quietest } from "./quiet.ts";

const loud = (length: number) => Float32Array.from({ length }, (_, at) => (at % 2 ? 0.5 : -0.5));

it("cuts in the middle of the quietest stretch", () => {
  const samples = loud(1000);
  samples.fill(0.01, 700, 750);
  samples.fill(0, 850, 900);

  expect(quietest(samples, 400, 50)).toBe(875);
});

it("only looks near the end", () => {
  const samples = loud(1000);
  samples.fill(0, 100, 300);
  samples.fill(0.1, 800, 850);

  expect(quietest(samples, 400, 50)).toBe(825);
});
