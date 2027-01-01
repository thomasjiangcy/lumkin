import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Console, Effect } from "effect";

import { run } from "../ios/simulator.ts";
import { xcodebuild } from "./build.ts";

const pictures = Effect.gen(function* () {
  const [, , only = ""] = process.argv;
  const shown = `${import.meta.dirname}/dist/pictures`;

  yield* xcodebuild("build", "Workbench");
  yield* run(
    "dist/build/Build/Products/Debug/Workbench.app/Contents/MacOS/Workbench",
    ["-pictures", shown, "-only", only],
    {},
    import.meta.dirname,
  );
  yield* Console.log(shown);
});

NodeRuntime.runMain(pictures);
