import { inZone, isDay, shown, type Times } from "./times.ts";

export type Repeats = { readonly rule: string; readonly skipped: ReadonlyArray<string> };

const prefix = "RRULE:";
const skipping = /^EXDATE(?:;([^:]*))?:(.+)$/i;
const written = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z?))?$/;

const local = (value: string, given: string | undefined, { starts, timeZone }: Times) => {
  const [, year, month, day, hour, minute, utc] = written.exec(value) ?? [];

  if (year === undefined) {
    return [];
  }
  const date = `${year}-${month}-${day}`;

  if (timeZone === null) {
    return [date];
  }
  if (hour === undefined) {
    return [`${date}${starts.slice(10)}`];
  }
  const time = `${date}T${hour}:${minute}`;
  const zone = utc === "Z" ? "UTC" : (given ?? timeZone);

  return [inZone({ starts: time, ends: time, timeZone: zone }, timeZone).starts];
};

const skippedOn = (line: string, times: Times) => {
  const [, params = "", values = ""] = skipping.exec(line) ?? [];
  const zone = /(?:^|;)TZID=([^;]+)/i.exec(params)?.[1];

  return values.split(",").flatMap((value) => local(value.trim(), zone, times));
};

export const repeatsOf = (recurrence: ReadonlyArray<string>, times: Times): Repeats | undefined => {
  const rule = recurrence.find((line) => line.startsWith(prefix))?.slice(prefix.length);

  return rule === undefined
    ? undefined
    : { rule, skipped: recurrence.flatMap((line) => skippedOn(line, times)) };
};

const digits = (time: string) =>
  isDay(time)
    ? time.replaceAll("-", "")
    : shown(Temporal.PlainDateTime.from(time)).replaceAll(/[-:]/g, "") + "00";

export const linesOf = (repeats: Repeats | null, timeZone: string | null) =>
  repeats === null
    ? []
    : [
        `${prefix}${repeats.rule}`,
        ...(repeats.skipped.length === 0
          ? []
          : [
              `EXDATE;${timeZone === null ? "VALUE=DATE" : `TZID=${timeZone}`}:${repeats.skipped.map(digits).join(",")}`,
            ]),
      ];
