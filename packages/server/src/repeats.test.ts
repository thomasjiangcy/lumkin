import { expect, it } from "@effect/vitest";

import { problemWith, timesOf } from "./repeats.ts";

const at = (time: string) => Temporal.Instant.from(time).epochMilliseconds;

const next = (start: string, rule: string, zone: string, from: string, count = 3) => {
  const times = timesOf({ start, rule }, zone);
  const found: Array<string> = [];
  let time: number | undefined = at(from);

  while (found.length < count && time !== undefined) {
    time = times.after(time);
    found.push(
      time === undefined
        ? "none"
        : Temporal.Instant.fromEpochMilliseconds(time)
            .toZonedDateTimeISO(zone)
            .toString({ smallestUnit: "minute", timeZoneName: "never" }),
    );
  }

  return found;
};

const tokyo = "Asia/Tokyo";
const newYork = "America/New_York";
const early = "2026-12-24T00:00:00Z";

it("finds the times people ask for", () => {
  const from = (rule: string) => next("2026-12-25T09:00", rule, tokyo, early);

  expect(from("FREQ=WEEKLY;BYDAY=MO")).toEqual([
    "2026-12-28T09:00+09:00",
    "2027-01-04T09:00+09:00",
    "2027-01-11T09:00+09:00",
  ]);
  expect(from("FREQ=WEEKLY;INTERVAL=2")).toEqual([
    "2026-12-25T09:00+09:00",
    "2027-01-08T09:00+09:00",
    "2027-01-22T09:00+09:00",
  ]);
  expect(from("FREQ=MONTHLY;BYMONTHDAY=31").at(-1)).toBe("2027-03-31T09:00+09:00");
  expect(from("FREQ=MONTHLY;BYMONTHDAY=-1").at(-1)).toBe("2027-02-28T09:00+09:00");
  expect(from("FREQ=DAILY;COUNT=2")).toEqual([
    "2026-12-25T09:00+09:00",
    "2026-12-26T09:00+09:00",
    "none",
  ]);
});

it("ends on the last day it's meant to, however that's written", () => {
  for (const until of ["20261226", "20261226T090000", "20261226T000000Z"]) {
    expect(next("2026-12-25T09:00", `FREQ=DAILY;UNTIL=${until}`, tokyo, early)).toEqual([
      "2026-12-25T09:00+09:00",
      "2026-12-26T09:00+09:00",
      "none",
    ]);
  }
  expect(
    next("2026-12-25T09:00", "FREQ=HOURLY;UNTIL=20261225T100000", tokyo, early).slice(1),
  ).toEqual(["2026-12-25T10:00+09:00", "none"]);
});

it("keeps to the clock when clocks change, just after a time they skip, and once if it repeats", () => {
  expect(next("2027-03-13T02:30", "FREQ=DAILY", newYork, "2027-03-13T00:00:00Z")).toEqual([
    "2027-03-13T02:30-05:00",
    "2027-03-14T03:30-04:00",
    "2027-03-15T02:30-04:00",
  ]);
  expect(next("2026-10-31T01:30", "FREQ=DAILY", newYork, "2026-10-31T00:00:00Z")).toEqual([
    "2026-10-31T01:30-04:00",
    "2026-11-01T01:30-04:00",
    "2026-11-02T01:30-05:00",
  ]);
  expect(next("2026-11-01T00:30", "FREQ=HOURLY", newYork, "2026-11-01T04:00:00Z", 4)).toEqual([
    "2026-11-01T00:30-04:00",
    "2026-11-01T01:30-04:00",
    "2026-11-01T01:30-05:00",
    "2026-11-01T02:30-05:00",
  ]);
});

it("keeps hours to the hours it's given", () => {
  expect(
    next("2026-12-25T09:00", "FREQ=HOURLY;BYHOUR=9,10;BYDAY=FR", tokyo, "2026-12-24T00:00:00Z"),
  ).toEqual(["2026-12-25T09:00+09:00", "2026-12-25T10:00+09:00", "2027-01-01T09:00+09:00"]);
});

it("finds the last time up to a moment, clock changes included", () => {
  const times = timesOf({ start: "2027-03-13T02:30", rule: "FREQ=DAILY" }, newYork);

  expect(times.upTo(at("2027-03-14T07:29:00Z"))).toBe(at("2027-03-13T07:30:00Z"));
  expect(times.upTo(at("2027-03-14T07:30:00Z"))).toBe(at("2027-03-14T07:30:00Z"));
  expect(times.upTo(at("2027-03-01T00:00:00Z"))).toBeUndefined();
});

it("says what's wrong with a rule that can't be used", () => {
  const problem = (rule: string) =>
    problemWith({ start: "2026-12-25T09:00", rule }, tokyo, at(early));

  expect(problem("FREQ=MINUTELY")).toBeUndefined();
  expect(problem("every monday")).toBe("it isn't an RRULE");
  expect(problem("FREQ=DAILY\nRDATE:20270101T000000Z")).toBe("it isn't an RRULE");
  expect(problem("FREQ=SECONDLY")).toContain("a minute is the shortest");
  expect(problem("FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30")).toBe("it has no time to come");
  expect(problem("FREQ=DAILY;UNTIL=20200101")).toBe("it has no time to come");
  expect(problem("FREQ=WEEKLY;BYDAY=XX")).toBe("Invalid BYDAY value: XX");
});
