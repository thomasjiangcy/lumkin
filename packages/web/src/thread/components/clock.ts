import { DateTime } from "effect";

import type { UpcomingEvent } from "@lumkin/api/events.ts";

import { dayOf } from "#domain/thread.ts";

export interface Clock {
  readonly now: number;
  readonly timeZone: string;
}

const zoned = (time: number, { timeZone }: Clock) => DateTime.makeZonedUnsafe(time, { timeZone });

export const dayLabel = (day: number, clock: Clock) => {
  const ago = Math.round((dayOf(clock.now, clock.timeZone) - day) / 86_400_000);

  return ago === 0
    ? "Today"
    : ago === -1
      ? "Tomorrow"
      : ago === 1
        ? "Yesterday"
        : DateTime.format(zoned(day, clock), { weekday: "long", day: "numeric", month: "long" });
};

export const timeOf = (time: number, clock: Clock) =>
  DateTime.format(zoned(time, clock), { hour: "numeric", minute: "2-digit" });

export const eventTime = (
  { from, to, allDay }: typeof UpcomingEvent.Type,
  sent: number,
  clock: Clock,
) => {
  const day = (time: number) => dayOf(time, clock.timeZone);
  const label = (time: number) => dayLabel(day(time), clock);
  const same = day(from) === day(to - 1);

  if (allDay) {
    return same ? `${label(from)}, all day` : `${label(from)} to ${label(to - 1)}`;
  }

  return `${day(from) === day(sent) ? "" : `${label(from)}, `}${timeOf(from, clock)} to ${same ? "" : `${label(to)}, `}${timeOf(to, clock)}`;
};

export const resetsAt = (time: number, clock: Clock) => {
  const days = Math.round(
    (dayOf(time, clock.timeZone) - dayOf(clock.now, clock.timeZone)) / 86_400_000,
  );
  const at = `at ${timeOf(time, clock)}`;

  return days <= 0
    ? at
    : days < 7
      ? `on ${DateTime.format(zoned(time, clock), { weekday: "long" })} ${at}`
      : `on ${DateTime.format(zoned(time, clock), { day: "numeric", month: "long" })} ${at}`;
};

export const greeting = (clock: Clock) => {
  const hour = DateTime.getPart(zoned(clock.now, clock), "hour");

  return hour >= 5 && hour < 12
    ? "Good morning."
    : hour >= 12 && hour < 18
      ? "Good afternoon."
      : "Good evening.";
};
