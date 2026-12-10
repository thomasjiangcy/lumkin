import { Effect, Schema } from "effect";

import { changeSetting as change, keys, settingsAbout } from "#settings.ts";
import { makeTool, text, ToolFailed } from "./tool.ts";

const listed = keys
  .map((key) => `- ${key}: ${settingsAbout[key].takes}. ${settingsAbout[key].description}`)
  .join("\n");

export const changeSetting = makeTool({
  name: "change_setting",
  description: `Changes one of the owner's settings, when they ask. The settings:\n${listed}`,
  parameters: Schema.Struct({
    key: Schema.Literals(keys),
    value: Schema.Union([Schema.Boolean, Schema.Number, Schema.String]),
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ key, value }) =>
    change(key, value).pipe(
      Effect.map((given) => text(`${key} is now ${JSON.stringify(given)}.`)),
      Effect.catch((error) =>
        error._tag === "CantChange"
          ? Effect.fail(new ToolFailed({ message: error.why }))
          : Effect.die(error),
      ),
    ),
});
