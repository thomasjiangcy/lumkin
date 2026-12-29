import { DateTime, Effect, Option } from "effect";

import { ownersZone } from "#settings.ts";
import { dateLocales, ownersLanguage } from "#words.ts";

export const ownersPlace = Effect.gen(function* () {
  const zone = DateTime.zoneMakeNamed(yield* ownersZone);

  return {
    timeZone: Option.match(zone, { onNone: () => "UTC", onSome: ({ id }) => id }),
    locale: dateLocales[yield* ownersLanguage],
  };
});
