import { Effect, Option, Schema } from "effect";

import {
  groupKeys,
  groupOf,
  groupSettingsAbout,
  readGroupSettings,
  updateGroupSetting,
} from "#external/group-settings.ts";
import { makeTool, noArguments, text, ToolFailed } from "./tool.ts";

const listed = groupKeys
  .map(
    (key) => `- ${key}: ${groupSettingsAbout[key].takes}. ${groupSettingsAbout[key].description}`,
  )
  .join("\n");

const thisGroup = Effect.fnUntraced(function* (threadId: string) {
  const group = yield* Effect.orDie(groupOf(threadId));

  return yield* Option.match(group, {
    onNone: () => Effect.fail(new ToolFailed({ message: "This isn't a group." })),
    onSome: Effect.succeed,
  });
});

export const updateThisGroup = makeTool({
  name: "settings__update",
  description: `Changes one of this group's settings, when anyone here asks. The settings:\n${listed}`,
  parameters: Schema.Struct({
    key: Schema.Literals(groupKeys),
    value: Schema.Boolean,
  }),
  replay: "safe",
  run: ({ key, value }, { threadId }) =>
    Effect.gen(function* () {
      yield* Effect.orDie(updateGroupSetting(yield* thisGroup(threadId), key, value));

      return text(`${key} is now ${value} in this group.`);
    }),
});

export const readThisGroup = makeTool({
  name: "settings__read",
  description:
    "Reads this group's settings, with the value each one has right now. Use it when someone asks how something is set here.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: (_, { threadId }) =>
    Effect.gen(function* () {
      const settings = yield* Effect.orDie(readGroupSettings(yield* thisGroup(threadId)));

      return text(
        groupKeys
          .map(
            (key) =>
              `${key}: ${settings[key]}${settings[key] === groupSettingsAbout[key].default ? " (default)" : ""}`,
          )
          .join("\n"),
      );
    }),
});
