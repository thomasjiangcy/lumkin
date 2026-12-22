import { RRuleTemporal } from "rrule-temporal";

type Repeat = { readonly start: string; readonly rule: string };

const longestShift = { hours: 3 };
const countsHours = (rule: string) =>
  /(^|;)FREQ=(HOURLY|MINUTELY)(;|$)/.test(rule) && !/(^|;)BY/.test(rule);
const until = /(^|;)UNTIL=(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?(?=;|$)/;

const digits = (time: Temporal.PlainDateTime) =>
  time.toString({ smallestUnit: "second" }).replaceAll(/[-:]/g, "");

const instantOf = (time: Temporal.PlainDateTime, zone: string) =>
  time.toZonedDateTime(zone).epochMilliseconds;

export const wallTime = (time: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone).toPlainDateTime();

const withUntil = (rule: string, zone: string, endsAt: (local: Temporal.PlainDateTime) => string) =>
  rule.replace(
    until,
    (_, before: string, year, month, day, hour = "23", minute = "59", second = "59", utc = "") => {
      const time = Temporal.PlainDateTime.from(
        `${year}-${month}-${day}T${hour}:${minute}:${second}`,
      );
      const local = utc === "Z" ? wallTime(instantOf(time, "UTC"), zone) : time;

      return `${before}UNTIL=${endsAt(local)}`;
    },
  );

const inHours = ({ start, rule }: Repeat, zone: string) => {
  const utc = (local: Temporal.PlainDateTime) => digits(wallTime(instantOf(local, zone), "UTC"));
  const ends = withUntil(rule, zone, (local) => `${utc(local)}Z`);
  const times = new RRuleTemporal({
    rruleString: `DTSTART;TZID=UTC:${utc(Temporal.PlainDateTime.from(start))}\nRRULE:${ends}`,
  });
  const at = (time: number) =>
    Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO("UTC");

  return {
    after: (time: number) => times.next(at(time), false)?.epochMilliseconds,
    upTo: (time: number) => times.previous(at(time), true)?.epochMilliseconds,
  };
};

const onTheClock = ({ start, rule }: Repeat, zone: string) => {
  const ends = withUntil(rule, zone, (local) => `${digits(local)}Z`);
  const times = new RRuleTemporal({
    rruleString: `DTSTART;TZID=UTC:${digits(Temporal.PlainDateTime.from(start))}\nRRULE:${ends}`,
  });
  const instant = (time: Temporal.ZonedDateTime) => instantOf(time.toPlainDateTime(), zone);
  const near = (time: number) => wallTime(time, zone).toZonedDateTime("UTC");

  return {
    after: (time: number) => {
      let next = times.next(near(time).subtract(longestShift), true);

      while (next !== null && instant(next) <= time) {
        next = times.next(next, false);
      }

      return next === null ? undefined : instant(next);
    },
    upTo: (time: number) => {
      let last = times.previous(near(time).add(longestShift), true);

      while (last !== null && instant(last) > time) {
        last = times.previous(last, false);
      }

      return last === null ? undefined : instant(last);
    },
  };
};

export const timesOf = (repeat: Repeat, zone: string) =>
  countsHours(repeat.rule) ? inHours(repeat, zone) : onTheClock(repeat, zone);

export const problemWith = (repeat: Repeat, zone: string, now: number) => {
  if (!/^[A-Z0-9=;,+-]+$/.test(repeat.rule)) {
    return "it isn't an RRULE";
  }
  if (/(^|;)(FREQ=SECONDLY|BYSECOND=)/.test(repeat.rule)) {
    return "it repeats by the second, and a minute is the shortest";
  }
  try {
    return timesOf(repeat, zone).after(now) === undefined ? "it has no time to come" : undefined;
  } catch (error) {
    return /iterations/i.test(String(error))
      ? "it has no time to come"
      : error instanceof Error
        ? error.message
        : String(error);
  }
};
