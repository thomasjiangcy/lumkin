import { DateTime, Effect } from "effect";

import { makeTool, noArguments } from "./tool.ts";

export const currentTime = makeTool({
  name: "current_time",
  description: "The current date and time, in UTC.",
  parameters: noArguments,
  replay: "safe",
  execution: "parallel",
  run: () =>
    Effect.map(DateTime.now, (now) => [{ type: "text", text: DateTime.formatIso(now) }] as const),
});
