import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Console, Effect } from "effect";

import { lumkinToTest, passed } from "./real-lumkin.ts";
import { simulatorNamed, xcrun } from "./simulator.ts";

const test = Effect.gen(function* () {
  const [device, { page, settings }] = yield* Effect.all(
    [simulatorNamed("Lumkin tests"), lumkinToTest],
    { concurrency: "unbounded" },
  );
  const output = yield* xcrun(
    [
      "xcodebuild",
      "test",
      "-project",
      "Lumkin.xcodeproj",
      "-scheme",
      "Lumkin",
      "-destination",
      `platform=iOS Simulator,id=${device}`,
    ],
    settings,
  );

  yield* Console.log(yield* passed(output, page, "iphone"));
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

NodeRuntime.runMain(test);
