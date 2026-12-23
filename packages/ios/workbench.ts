import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Effect } from "effect";

import { simulatorNamed, workbench, workbenchOn, xcrun } from "./simulator.ts";

const show = Effect.gen(function* () {
  const [, , model] = process.argv;
  const device = yield* model === undefined
    ? simulatorNamed("Lumkin workbench")
    : simulatorNamed(`Lumkin workbench, ${model}`, model);

  yield* workbenchOn(device);
  yield* xcrun(["simctl", "launch", "--terminate-running-process", device, workbench]);
  yield* xcrun(["open", "-g", "-a", "DeviceHub"]);
});

NodeRuntime.runMain(show);
