import { expect, it } from "@effect/vitest";

import { isNewer } from "./releases.ts";

it("knows a newer release from an older one, or one that isn't a release", () => {
  expect(isNewer("0.13.0", "0.12.9")).toBe(true);
  expect(isNewer("0.12.10", "0.12.9")).toBe(true);
  expect(isNewer("1.0.0", "0.99.99")).toBe(true);
  expect(isNewer("0.12.9", "0.12.9")).toBe(false);
  expect(isNewer("0.12.9", "0.13.0")).toBe(false);
  expect(isNewer("0.13.0-3-gabc1234", "0.12.0")).toBe(false);
  expect(isNewer("0.13.0/../../evil", "0.12.0")).toBe(false);
  expect(isNewer("0.13.0", "dev")).toBe(false);
});
