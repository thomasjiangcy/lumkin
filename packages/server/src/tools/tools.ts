import { Context } from "effect";

import { currentTime } from "./time.ts";
import type { Tool } from "./tool.ts";

/** The tools offered to the model. Tests offer their own. */
export const Tools = Context.Reference<ReadonlyArray<Tool>>("lumkin/Tools", {
  defaultValue: () => [currentTime],
});
