import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { run, target } from "./lumkin.ts";

it.live("prints its version, help with no command, and refuses an unknown one", () =>
  Effect.gen(function* () {
    const version = yield* run(["version"]);
    const help = yield* run([]);
    const unknown = yield* run(["nope"]);

    expect(version.code).toBe(0);
    // Built, it is the release or commit it was built from.
    expect(version.stdout.trim()).toMatch(target === "source" ? /^dev$/ : /^(?!dev$)\S+$/);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("serve");
    expect(unknown.code).toBe(1);
    expect(unknown.stdout + unknown.stderr).toContain('Unknown subcommand "nope"');
  }),
);
