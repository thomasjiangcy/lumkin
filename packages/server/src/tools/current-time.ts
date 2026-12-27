import { DateTime, Effect, Option } from "effect";

import { readSettings } from "#settings.ts";
import { makeTool, noArguments, text } from "./tool.ts";

export const currentTime = makeTool({
  name: "current_time",
  description: "The current date and time, in the owner's time zone.",
  parameters: noArguments,
  replay: "safe",
  readOnly: true,
  execution: "parallel",
  run: () =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const zone = (yield* Effect.orDie(readSettings()))["locale.time_zone"];

      return Option.match(DateTime.setZoneNamed(now, zone), {
        onNone: () =>
          text(
            `${DateTime.formatIso(now)}, in UTC. The owner's time zone isn't known, so ask them where they're based and save it with settings__update.`,
          ),
        onSome: (local) => text(DateTime.formatIsoZoned(local)),
      });
    }),
});
