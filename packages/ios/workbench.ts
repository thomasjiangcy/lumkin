import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Effect } from "effect";

import { simulatorNamed, workbench, workbenchOn, xcrun } from "./simulator.ts";

const show = Effect.gen(function* () {
  const device = yield* simulatorNamed("Lumkin workbench");

  yield* workbenchOn(device);
  yield* xcrun(["simctl", "launch", "--terminate-running-process", device, workbench]);
  yield* xcrun(["open", "-g", "-a", "DeviceHub"]);
});

NodeRuntime.runMain(show);
