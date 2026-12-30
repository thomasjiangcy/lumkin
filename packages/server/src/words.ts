import { Effect } from "effect";
import type { Headers } from "effect/http";

import { type Language, languageFor, wordsIn } from "@lumkin/words/languages.ts";
import { readSettings } from "#settings.ts";

export const ownersLanguage = Effect.map(
  Effect.orDie(Effect.suspend(() => readSettings())),
  (settings) => settings["locale.language"],
);

export const ownersWords = Effect.map(ownersLanguage, (language) => wordsIn[language]);

export const dateLocales: Readonly<Record<Language, string>> = {
  en: "en-GB",
  "zh-Hans": "zh-Hans",
};

export const momentIn = (language: Language, time: number, zone: string, now: number) => {
  const at = (moment: number) =>
    Temporal.Instant.fromEpochMilliseconds(moment).toZonedDateTimeISO(zone);
  const clock = at(time).toPlainTime().toString({ smallestUnit: "minute" });

  return at(time).toPlainDate().equals(at(now).toPlainDate())
    ? clock
    : wordsIn[language].timesDayTime({
        day: new Intl.DateTimeFormat(dateLocales[language], {
          day: "numeric",
          month: "long",
          timeZone: zone,
        }).format(time),
        time: clock,
      });
};

export const browsersLanguage = (headers: Headers.Headers) =>
  languageFor(
    (headers["accept-language"] ?? "")
      .split(",")
      .map((each) => {
        const [tag = "", weight = "q=1"] = each.split(";").map((part) => part.trim());

        return { tag, weight: Number(weight.replace("q=", "")) };
      })
      .filter(({ weight }) => weight > 0)
      .toSorted((a, b) => b.weight - a.weight)
      .map(({ tag }) => tag),
  );
