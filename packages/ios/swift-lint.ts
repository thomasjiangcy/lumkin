import { join } from "node:path";

import { Console, Effect } from "effect";

import { run, xcrun } from "./simulator.ts";

export const lintSwift = (code: ReadonlyArray<string>) => {
  const layout = xcrun([
    "swift-format",
    "lint",
    "--strict",
    "--parallel",
    "--recursive",
    "--configuration",
    ".swift-format",
    ...code,
  ]);
  const mistakes = Effect.gen(function* () {
    const swift = yield* xcrun(["--find", "swift"]);
    yield* run("swiftlint", ["lint", "--quiet", "--config", ".swiftlint.yml", ...code], {
      TOOLCHAIN_DIR: join(swift.trim(), "../../.."),
    });
  });

  return process.platform === "darwin"
    ? Effect.all([layout, mistakes], { concurrency: "unbounded", discard: true })
    : Console.log("Swift is only linted on a Mac");
};
