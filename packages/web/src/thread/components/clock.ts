import { DateTime } from "effect";

import type { UpcomingEvent } from "@lumkin/api/events.ts";

import { dayOf } from "#domain/thread.ts";
import { locale, words } from "#words.ts";

export interface Clock {
  readonly now: number;
  readonly timeZone: string;
}

const zoned = (time: number, { timeZone }: Clock) => DateTime.makeZonedUnsafe(time, { timeZone });

export const dayLabel = (day: number, clock: Clock) => {
  const ago = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return ago === 0
    ? words.timesToday
    : ago === -1
      ? words.timesTomorrow
      : ago === 1
        ? words.timesYesterday
        : DateTime.format(zoned(day, clock), {
            locale,
            weekday: "long",
            day: "numeric",
            month: "long",
          });
};

export const timeOf = (time: number, clock: Clock) =>
  DateTime.format(zoned(time, clock), { locale, hour: "numeric", minute: "2-digit" });

export const eventTime = (
  { from, to, allDay }: typeof UpcomingEvent.Type,
  sent: number,
  clock: Clock,
) => {
  const day = (time: number) => dayOf(time, clock.timeZone);
  const label = (time: number) => dayLabel(day(time), clock);
  const same = day(from) === day(to - 1);

  if (allDay) {
    return same
      ? words.timesAllDay({ day: label(from) })
      : words.timesRange({ from: label(from), to: label(to - 1) });
  }
  const at = (time: number, dated: boolean) =>
    dated
      ? words.timesDayTime({ day: label(time), time: timeOf(time, clock) })
      : timeOf(time, clock);

  return words.timesRange({ from: at(from, day(from) !== day(sent)), to: at(to, !same) });
};

export const resetsAt = (time: number, clock: Clock) => {
  const days = Math.round(
    (dayOf(time, clock.timeZone) - dayOf(clock.now, clock.timeZone)) / 86_400_000,
  );

  return days <= 0
    ? words.timesAt({ time: timeOf(time, clock) })
    : words.timesOnAt({
        day: DateTime.format(
          zoned(time, clock),
          days < 7 ? { locale, weekday: "long" } : { locale, day: "numeric", month: "long" },
        ),
        time: timeOf(time, clock),
      });
};

export const greeting = (clock: Clock) => {
  const hour = DateTime.getPart(zoned(clock.now, clock), "hour");

  return hour >= 5 && hour < 12
    ? words.helloMorning
    : hour >= 12 && hour < 18
      ? words.helloAfternoon
      : words.helloEvening;
};
