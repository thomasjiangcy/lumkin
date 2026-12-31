import type { UpcomingEvent } from "@lumkin/api/events.ts";
import { type Language, wordsIn } from "@lumkin/words/languages.ts";
import { dateLocales } from "#words.ts";

export const escaped = (words: string) => words.replace(/[\\`*_[\]<>#~|]/g, "\\$&");

const written = (line: string) =>
  line
    .split(/(https?:\/\/\S+)/)
    .map((piece, index) => (index % 2 === 1 ? piece : escaped(piece).replaceAll("&", "\\&")))
    .join("")
    .replace(/^([-+=]|\d+(?=[.)]))/, (start) => (/\d/.test(start) ? `${start}\\` : `\\${start}`))
    .replaceAll(/^ +| {2,}/g, (spaces) => "\u00a0".repeat(spaces.length));

export const literally = (text: string) =>
  text
    .replaceAll("\t", "    ")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/^\n+|\n+$/g, "")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.split("\n").map(written).join("\\\n"))
    .join("\n\n");

export const headed = (title: string, text: string) => `**${escaped(title)}**\n\n${text}`;

export const eventWords = (
  language: Language,
  { from, to, allDay, place }: typeof UpcomingEvent.Type,
  zone: string,
  now: number,
) => {
  const words = wordsIn[language];
  const at = (time: number) =>
    Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone);
  const clock = (time: number) => at(time).toPlainTime().toString({ smallestUnit: "minute" });
  const days = new Intl.DateTimeFormat(dateLocales[language], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: zone,
  });
  const day = (time: number) => days.format(time);
  const [first, last] = [day(from), day(to - 1)];
  const starts = clock(from);
  const when = allDay
    ? first === last
      ? words.timesAllDay({ day: first })
      : words.timesRange({ from: first, to: last })
    : words.timesRange({
        from: first === day(now) ? starts : words.timesDayTime({ day: first, time: starts }),
        to: first === last ? clock(to) : words.timesDayTime({ day: day(to), time: clock(to) }),
      });

  return escaped(place === "" ? when : words.timesAtPlace({ when, place }));
};
