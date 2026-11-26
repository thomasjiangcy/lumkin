import { Context } from "effect";

import { currentTime } from "./time.ts";
import type { Tool } from "./tool.ts";

/** Every tool Lumkin has, all offered to the model for now. Tests register their own. */
export const ToolRegistry = Context.Reference<ReadonlyArray<Tool>>("lumkin/ToolRegistry", {
  defaultValue: () => [currentTime],
});
