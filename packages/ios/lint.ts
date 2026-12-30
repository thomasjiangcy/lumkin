import * as NodeRuntime from "@effect/platform-node/NodeRuntime";

import { lintSwift } from "./swift-lint.ts";

NodeRuntime.runMain(
  lintSwift(["Lumkin", "LumkinTests", "Notifier", "Shared", "SharedTests", "Sharer", "Workbench"]),
);
