import { expect, it } from "@effect/vitest";

import { meanOf } from "./vectors.ts";

it("averages the rows and makes the result one long", () => {
  expect(meanOf(Float32Array.from([1, 0, 5, 8]), 2)).toEqual(Float32Array.from([0.6, 0.8]));
});
