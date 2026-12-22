export type Times = {
  readonly starts: string;
  readonly ends: string;
  readonly timeZone: string | null;
};

export type Span = { readonly from: number; readonly to: number };

const day = /^\d{4}-\d\d-\d\d$/;
const minute = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

export const isDay = (time: string) => day.test(time);

const shown = (time: Temporal.PlainDateTime) => time.toString({ smallestUnit: "minute" });

const instantOf = (time: string, zone: string) =>
  Temporal.PlainDateTime.from(time).toZonedDateTime(zone);

export const isTime = (time: string, zone: string) => {
  try {
    return isDay(time)
      ? Temporal.PlainDate.from(time).toString() === time
      : minute.test(time) && shown(instantOf(time, zone).toPlainDateTime()) === time;
  } catch {
    return false;
  }
};

export const startOfDay = (date: string, zone: string) =>
  Temporal.PlainDate.from(date).toZonedDateTime(zone).epochMilliseconds;

export const dayAfter = (date: string) => Temporal.PlainDate.from(date).add({ days: 1 }).toString();

const dayBefore = (date: string) => Temporal.PlainDate.from(date).subtract({ days: 1 }).toString();

export const today = (now: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone).toPlainDate().toString();

export const spanOf = ({ starts, ends, timeZone }: Times, zone: string): Span =>
  timeZone === null
    ? { from: startOfDay(starts, zone), to: startOfDay(ends, zone) }
    : {
        from: instantOf(starts, timeZone).epochMilliseconds,
        to: instantOf(ends, timeZone).epochMilliseconds,
      };

export const usualEnd = (starts: string, zone: string) =>
  isDay(starts)
    ? dayAfter(starts)
    : shown(instantOf(starts, zone).add({ hours: 1 }).toPlainDateTime());

export const movedEnd = (before: Times, starts: string, zone: string) => {
  if (isDay(starts) !== (before.timeZone === null)) {
    return usualEnd(starts, zone);
  }
  if (before.timeZone === null) {
    const days = Temporal.PlainDate.from(before.starts).until(before.ends);

    return Temporal.PlainDate.from(starts).add(days).toString();
  }
  const { from, to } = spanOf(before, zone);

  return shown(
    instantOf(starts, zone)
      .add({ milliseconds: to - from })
      .toPlainDateTime(),
  );
};

const localTo = (time: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone).toPlainDateTime();

export const inZone = (times: Times, zone: string): Times => {
  if (times.timeZone === null || times.timeZone === zone) {
    return times;
  }
  const { from, to } = spanOf(times, zone);

  return { starts: shown(localTo(from, zone)), ends: shown(localTo(to, zone)), timeZone: zone };
};

const withWeekday = (time: string) =>
  `${Temporal.PlainDate.from(time).toLocaleString("en", { weekday: "short" })} ${time}`;

export const timesIn = (times: Times, zone: string) => {
  const { starts, ends, timeZone } = inZone(times, zone);

  if (timeZone === null) {
    const last = dayBefore(ends);

    return last <= starts
      ? `all day ${withWeekday(starts)}`
      : `all day from ${withWeekday(starts)} to ${withWeekday(last)}`;
  }
  const [date, time] = ends.split("T");

  return `${withWeekday(starts)} to ${starts.startsWith(`${date}T`) ? time : withWeekday(ends)}`;
};
