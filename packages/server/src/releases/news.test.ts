import { expect, it } from "@effect/vitest";

import written from "../../../../whats-new.json" with { type: "json" };
import { shortVersion } from "@lumkin/words/versions.ts";

it("says what's new in a few short lines, in each language", () => {
  const { version, en, "zh-Hans": chinese } = written;

  expect(shortVersion(version)).toMatch(/^\d+\.\d+$/);
  expect(en.length).toBeGreaterThan(0);
  expect(en.length).toBeLessThanOrEqual(6);
  expect(chinese).toHaveLength(en.length);
  expect([...en, ...chinese].filter((line) => line.length > 80 || /[.。]$/.test(line))).toEqual([]);
});
