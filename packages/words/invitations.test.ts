import { expect, it } from "@effect/vitest";

import type { Held as HeldSchema } from "@lumkin/api/held.ts";
import { cardOf, foldedWords } from "./src/cards.ts";
import { en } from "./src/en.ts";
import { dayPage, initialOf } from "./src/invitations.ts";

type Held = typeof HeldSchema.Type;
type Invitation = Extract<Held["action"], { kind: "invitation" }>;

const maya = { name: "Maya", email: "maya@example.com" };
const tom = { name: "", email: "tom@example.com" };
const dinner: Invitation = {
  kind: "invitation",
  account: "ana@example.com",
  calendarId: "00000000-0000-4000-8000-000000000001",
  event: null,
  title: "Dinner",
  place: "At home",
  notes: "",
  starts: "2027-01-09T19:00",
  ends: "2027-01-09T22:00",
  timeZone: "Asia/Tokyo",
  abroad: false,
  repeats: null,
  nextDates: [],
  lastDate: null,
  goesOn: false,
  busy: true,
  visibility: "default",
  videoCall: false,
  guests: [maya],
  alsoTold: [],
};
const dates = { locale: "en-GB", hourCycle: "h23" } as const;
const changedAt = Date.UTC(2026, 11, 29);
const card = (action: Invitation, before: Invitation | null = null, showFrom = false) =>
  cardOf(en, dates, { action, state: "waiting", changedAt }, before, showFrom);
const lines = (given: Partial<Invitation>) =>
  card({ ...dinner, ...given }).when.map(({ text }) => text);

it("writes the weekday out, and the year only when it's far off", () => {
  expect(lines({})).toEqual(["Saturday 9 January", "19:00 to 22:00"]);
  expect(lines({ ends: "2027-01-10T01:00" })).toEqual([
    "Saturday 9 January",
    "19:00 to Sunday 10 January, 01:00",
  ]);
  expect(lines({ ends: "2027-01-10T00:00" })[1]).toBe("19:00 to 00:00");
  expect(lines({ starts: "2028-01-09T19:00", ends: "2028-01-09T22:00" })[0]).toBe(
    "Sunday, 9 January 2028",
  );
  expect(lines({ timeZone: "Asia/Singapore", abroad: true })[1]).toBe(
    "19:00 to 22:00, Singapore Standard Time",
  );
});

it("says whole days without times", () => {
  const day = { timeZone: null, starts: "2027-02-05" };

  expect(lines({ ...day, ends: "2027-02-06" })).toEqual(["Friday 5 February, all day"]);
  expect(lines({ ...day, ends: "2027-02-08" })).toEqual(["Friday 5 February to Sunday 7 February"]);
});

it("names the next dates of one that repeats", () => {
  const nextDates = ["2027-01-16T19:00", "2027-01-23T19:00"];
  const after = (given: Partial<Invitation>) =>
    card({ ...dinner, nextDates, ...given }).under[0]?.text;

  expect(after({})).toBe("Then Saturday 16 January; Saturday 23 January");
  expect(after({ goesOn: true })).toBe("Then Saturday 16 January; Saturday 23 January, and so on");
  expect(after({ lastDate: "2027-03-13T19:00" })).toBe(
    "Then Saturday 16 January; Saturday 23 January, and so on until Saturday 13 March",
  );
});

it("marks only what's new", () => {
  const now = card(
    { ...dinner, ends: "2027-01-09T23:00", guests: [maya, tom], videoCall: true },
    dinner,
  );

  expect(now.when.map(({ changed }) => changed)).toEqual([false, true]);
  expect(now.title.changed).toBe(false);
  expect(now.under).toEqual([
    { text: "At home", changed: false },
    { text: "With a video call link", changed: true },
  ]);
  expect(now.guests.map(({ changed }) => changed)).toEqual([false, true]);
});

it("says whose calendar it comes from, and who else hears about it", () => {
  const { lines, alsoTold } = card({ ...dinner, alsoTold: [maya, tom] }, null, true);

  expect(lines.map(({ text }) => text)).toEqual(["From ana@example.com"]);
  expect(alsoTold).toBe("Maya, tom@example.com will be told too");
});

it("says how it ended in one line", () => {
  const ended = (state: Held["state"], guests: Invitation["guests"] = [maya]) =>
    foldedWords(en, { state, action: { ...dinner, guests }, answer: null });

  expect(ended("done")).toBe("Invited Maya");
  expect(ended("done", [maya, tom])).toBe("Invited Maya and tom@example.com");
  expect(ended("done", [maya, tom, maya])).toBe("Invited Maya and 2 others");
  expect(ended("dropped")).toBe("Nobody was invited");
  expect(ended("replaced")).toBe("Earlier version");
});

it("draws the day and the guests' initials in any language", () => {
  expect(dayPage("en-GB", dinner)).toEqual({ weekday: "Sat", day: "9" });
  expect(dayPage("zh-Hans", dinner)).toEqual({ weekday: "周六", day: "9" });
  expect([maya, tom, { name: "李雷", email: "li@example.com" }].map(initialOf)).toEqual([
    "M",
    "T",
    "李",
  ]);
});
