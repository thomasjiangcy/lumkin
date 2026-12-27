import { expect, it } from "@effect/vitest";

import { dueNow, inTheDay, nextSetTime } from "./times.ts";

const zone = "Asia/Tokyo";
const at = (iso: string) => Date.parse(`${iso}+09:00`);

it("has set times at 8:00 and 18:00 where the owner is", () => {
  expect(nextSetTime(at("2026-12-20T03:00"), zone)).toBe(at("2026-12-20T08:00"));
  expect(nextSetTime(at("2026-12-20T08:00"), zone)).toBe(at("2026-12-20T18:00"));
  expect(nextSetTime(at("2026-12-20T18:30"), zone)).toBe(at("2026-12-21T08:00"));
});

it("leaves the night alone", () => {
  expect(inTheDay(at("2026-12-20T10:10"), zone)).toBe(at("2026-12-20T10:10"));
  expect(inTheDay(at("2026-12-20T23:05"), zone)).toBe(at("2026-12-21T07:00"));
  expect(inTheDay(at("2026-12-20T03:10"), zone)).toBe(at("2026-12-20T07:00"));
});

it("looks once for everything that's due, and says why", () => {
  const reasons = [
    { at: at("2026-12-20T10:10"), why: "urgent" },
    { at: at("2026-12-20T10:12"), why: "quiet" },
    { at: at("2026-12-20T10:12"), why: "urgent" },
    { at: at("2026-12-20T18:00") },
  ];

  expect(dueNow(reasons, at("2026-12-20T10:00"), zone)).toBeUndefined();
  expect(dueNow(reasons, at("2026-12-20T10:15"), zone)).toEqual({
    at: at("2026-12-20T10:10"),
    atSetTime: false,
    why: ["urgent", "quiet"],
  });
  expect(dueNow(reasons, at("2026-12-20T18:01"), zone)).toEqual({
    at: at("2026-12-20T18:00"),
    atSetTime: true,
    why: ["It's one of the times you look each day.", "urgent", "quiet"],
  });
});

it("makes up for set times it missed with one look", () => {
  const missed = [{ at: at("2026-12-20T08:00") }];

  expect(dueNow(missed, at("2026-12-21T09:00"), zone)?.at).toBe(at("2026-12-21T08:00"));
});
