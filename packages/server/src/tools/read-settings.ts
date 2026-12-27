import { Effect, Option } from "effect";

import type { Settings } from "@lumkin/api";
import { Models } from "#model/models.ts";
import { keys, readSettings as read, settingsAbout } from "#settings.ts";
import { makeTool, noArguments, text } from "./tool.ts";

export const readSettings = makeTool({
  name: "settings__read",
  description:
    "Reads all of the owner's settings, with the value each one has right now, including the model you think with. Use it when they ask how something is set, or which model you are.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: () =>
    Effect.gen(function* () {
      const settings = yield* Effect.orDie(read());
      const model = Option.getOrUndefined(yield* Effect.flatMap(Models, ({ current }) => current));
      const inUse: typeof Settings.Type = {
        ...settings,
        "model.provider": model?.provider ?? "",
        "model.name": model?.name ?? "",
        "model.reasoning_effort": model?.effort ?? "",
      };

      return text(
        keys
          .map((key) => {
            const isDefault = settings[key] === settingsAbout[key].default;

            return inUse[key] === ""
              ? `${key}: not set`
              : `${key}: ${inUse[key]}${isDefault ? " (default)" : ""}`;
          })
          .join("\n"),
      );
    }),
});
