import { join } from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Console, Effect } from "effect";

import { run, xcrun } from "./simulator.ts";

const code = ["Lumkin", "LumkinTests", "Notifier", "Shared", "Sharer", "Workbench"];

const layout = xcrun(["swift-format", "lint", "--strict", "--parallel", "--recursive", ...code]);

const mistakes = Effect.gen(function* () {
  const swift = yield* xcrun(["--find", "swift"]);
  yield* run("swiftlint", ["lint", "--quiet", ...code], {
    TOOLCHAIN_DIR: join(swift.trim(), "../../.."),
  });
});

NodeRuntime.runMain(
  process.platform === "darwin"
    ? Effect.all([layout, mistakes], { concurrency: "unbounded", discard: true })
    : Console.log("Swift is only linted on a Mac"),
);
