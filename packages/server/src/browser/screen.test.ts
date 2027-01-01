import { expect, it } from "@effect/vitest";

import { shapeFor } from "./screen.ts";

it("draws a page sharp on a phone, and as large as the screen can on a big window", () => {
  expect(shapeFor({ width: 393, height: 659 })).toEqual({ width: 392, height: 658, density: 2 });
  expect(shapeFor({ width: 1100, height: 640 })).toEqual({ width: 1100, height: 640, density: 1 });
  expect(shapeFor({ width: 3000, height: 100 })).toEqual({ width: 1920, height: 320, density: 1 });
});
