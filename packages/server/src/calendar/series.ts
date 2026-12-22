import { datesFrom } from "#repeats.ts";
import { dayBefore, isDay, movedEnd, type Times } from "./times.ts";

export type Series = Times & { readonly rule: string };

const zoneOf = ({ timeZone }: Times) => timeZone ?? "UTC";

const written = (date: Temporal.PlainDateTime, like: string) =>
  isDay(like) ? date.toPlainDate().toString() : date.toString({ smallestUnit: "minute" });

export function* datesOf(series: Series, from = series.starts, before?: string) {
  const { starts: start, rule } = series;

  for (const date of datesFrom({ start, rule }, zoneOf(series), from)) {
    const next = written(date, start);

    if (before !== undefined && next >= before) {
      return;
    }
    yield next;
  }
}

const firstOf = (series: Series, from?: string) => {
  const [first] = datesOf(series, from).take(1);

  return first;
};

export const dateOn = (series: Series, on: string) => {
  const first = firstOf(series, on);

  return first !== undefined && first.startsWith(on) ? first : undefined;
};

export const timesOn = (series: Times, starts: string): Times => ({
  starts,
  ends: movedEnd(series, starts, zoneOf(series)),
  timeZone: series.timeZone,
});

export const startingOnItsDays = (series: Series): Series => ({
  ...timesOn(series, firstOf(series) ?? series.starts),
  rule: series.rule,
});

const without = (rule: string, part: string) =>
  rule
    .split(";")
    .filter((each) => !each.startsWith(`${part}=`))
    .join(";");

export const splitAt = (series: Series, on: string) => {
  const before = datesOf(series, series.starts, on).toArray();
  const last = before.at(-1);

  if (last === undefined) {
    return undefined;
  }
  const ends = last.slice(0, 10) === on.slice(0, 10) ? `${last}:00` : dayBefore(on.slice(0, 10));
  const count = /(?:^|;)COUNT=(\d+)/.exec(series.rule)?.[1];
  const kept = without(without(series.rule, "COUNT"), "UNTIL");

  return {
    earlier: `${kept};UNTIL=${ends.replaceAll(/[-:]/g, "")}`,
    later:
      count === undefined
        ? series.rule
        : `${without(series.rule, "COUNT")};COUNT=${Number(count) - before.length}`,
  };
};

export const setsDays = (rule: string) => /(^|;)BY(DAY|MONTHDAY|YEARDAY|WEEKNO|MONTH)=/.test(rule);

export const shiftBetween = (from: string, to: string) => {
  const days = Temporal.PlainDate.from(from).until(Temporal.PlainDate.from(to)).days;

  return {
    days,
    move: (date: string) => Temporal.PlainDate.from(date).add({ days }).toString() + to.slice(10),
  };
};
