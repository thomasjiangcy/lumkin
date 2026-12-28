import { Effect, Option, Schema } from "effect";

import { ModelProvider } from "@lumkin/api/providers.ts";
import { currentProvider, Models } from "#model/models.ts";
import { connectedProviders } from "#model/providers.ts";
import {
  updateSetting as change,
  keys,
  namespaces,
  readSettings,
  settingsAbout,
} from "#settings.ts";
import { makeTool, AskOwner, text, ToolFailed } from "./tool.ts";

const listed = Object.entries(namespaces)
  .map(([namespace, about]) =>
    [
      `${namespace}: ${about}`,
      ...keys
        .filter((key) => key.startsWith(`${namespace}.`))
        .map((key) => `- ${key}: ${settingsAbout[key].takes}. ${settingsAbout[key].description}`),
    ].join("\n"),
  )
  .join("\n\n");

export const updateSetting = makeTool({
  name: "settings__update",
  description: `Changes one of the owner's settings, when they ask. A group has settings of its own, such as ambient mode, which are changed by asking you in that group. The settings:\n${listed}`,
  parameters: Schema.Struct({
    key: Schema.Literals(keys),
    value: Schema.Union([Schema.Boolean, Schema.Number, Schema.String]),
  }),
  replay: "safe",
  execution: "parallel",
  run: ({ key, value }) =>
    Effect.gen(function* () {
      if (key === "model.provider" && Schema.is(ModelProvider)(value)) {
        const connected = yield* Effect.orDie(connectedProviders);
        const current = yield* Effect.orDie(currentProvider);

        if (connected.includes(value) && value !== current) {
          return yield* new AskOwner({
            asking: { kind: "switch-model", to: { provider: value, name: null } },
          });
        }
      }
      if (key === "model.name" && typeof value === "string") {
        const models = yield* Models;
        const current = yield* models.current;
        const { "model.name": set } = yield* Effect.orDie(readSettings());
        const provider = yield* Effect.orDie(currentProvider);

        if (
          Option.isSome(current) &&
          provider !== undefined &&
          (value === "" ? set !== "" : value !== current.value.name)
        ) {
          yield* Effect.mapError(
            models.check(value, undefined),
            (message) => new ToolFailed({ message }),
          );
          return yield* new AskOwner({
            asking: { kind: "switch-model", to: { provider, name: value } },
          });
        }
      }

      return yield* change(key, value).pipe(
        Effect.map((given) => text(`${key} is now ${JSON.stringify(given)}.`)),
        Effect.catch((error) =>
          error._tag === "CantChange"
            ? Effect.fail(new ToolFailed({ message: error.why }))
            : Effect.die(error),
        ),
      );
    }),
});
