const setTimes = [8, 18];
const dayStarts = 7;
const dayEnds = 23;

const timesAround = (hours: ReadonlyArray<number>, time: number, zone: string) => {
  const today = Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone).toPlainDate();

  return [today.subtract({ days: 1 }), today, today.add({ days: 1 })].flatMap((day) =>
    hours.map(
      (hour) => day.toZonedDateTime({ timeZone: zone, plainTime: { hour } }).epochMilliseconds,
    ),
  );
};

const firstAfter = (hours: ReadonlyArray<number>, time: number, zone: string) =>
  Math.min(...timesAround(hours, time, zone).filter((each) => each > time));

export const nextSetTime = (after: number, zone: string) => firstAfter(setTimes, after, zone);

const lastSetTime = (upTo: number, zone: string) =>
  Math.max(...timesAround(setTimes, upTo, zone).filter((each) => each <= upTo));

export const isSetTime = (time: number, zone: string) => lastSetTime(time, zone) === time;

export const inTheDay = (time: number, zone: string) => {
  const { hour } = Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone);

  return hour >= dayStarts && hour < dayEnds ? time : firstAfter([dayStarts], time, zone);
};

export interface Reason {
  readonly at: number;
  readonly why?: string;
}

export const whysOf = (reasons: ReadonlyArray<Reason>) => [
  ...new Set(reasons.flatMap(({ why }) => (why === undefined ? [] : [why]))),
];

export const dueNow = (reasons: ReadonlyArray<Reason>, now: number, zone: string) => {
  const due = reasons.filter(({ at }) => at <= now);

  if (due.length === 0) {
    return undefined;
  }
  const atSetTime = due.some(({ at }) => isSetTime(at, zone));

  return {
    at: atSetTime ? lastSetTime(now, zone) : Math.min(...due.map(({ at }) => at)),
    atSetTime,
    why: [...(atSetTime ? ["It's one of the times you look each day."] : []), ...whysOf(due)],
  };
};
