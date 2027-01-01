import * as NodeRuntime from "@effect/platform-node/NodeRuntime";

import { lintSwift } from "../ios/swift-lint.ts";

NodeRuntime.runMain(
  lintSwift(["../mac/Lumkin", "../mac/LumkinTests", "../mac/Sharer", "../mac/Workbench"]),
);
