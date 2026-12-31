import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { run, target } from "./lumkin.ts";

it.live("prints the licenses of what it includes, to the last line", () =>
  Effect.gen(function* () {
    const { code, stdout } = yield* run(["licenses"]);

    expect(code).toBe(0);
    if (target === "executable") {
      expect(stdout).toContain("Node.js");
      expect(stdout).toMatch(/^sharp \S+ \(Apache-2\.0\)$/m);
      expect(stdout).toContain("GNU GENERAL PUBLIC LICENSE");
      expect(stdout.length).toBeGreaterThan(500_000);
    }
  }),
);
