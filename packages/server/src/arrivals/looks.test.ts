import { expect, it } from "@effect/vitest";

import { lookAt } from "./looks.ts";

const at = (iso: string) => Date.parse(`${iso}+09:00`);
const look = (sortedAs: "soon" | "later", createdAt: string, lastLook?: string) =>
  lookAt(
    [{ sortedAs, createdAt: at(createdAt) }],
    lastLook === undefined ? 0 : at(lastLook),
    "Asia/Tokyo",
  );

it("looks at what's soon after 10 minutes, but not at night", () => {
  expect(look("soon", "2026-12-20T10:00")).toBe(at("2026-12-20T10:10"));
  expect(look("soon", "2026-12-20T22:55")).toBe(at("2026-12-21T07:00"));
  expect(look("soon", "2026-12-20T03:00")).toBe(at("2026-12-20T07:00"));
});

it("looks at the rest at 8:00, 13:00 and 18:00", () => {
  expect(look("later", "2026-12-20T03:00")).toBe(at("2026-12-20T08:00"));
  expect(look("later", "2026-12-20T08:00")).toBe(at("2026-12-20T13:00"));
  expect(look("later", "2026-12-20T18:30")).toBe(at("2026-12-21T08:00"));
});

it("leaves what's left over for the next time", () => {
  expect(look("later", "2026-12-20T03:00", "2026-12-20T08:00")).toBe(at("2026-12-20T13:00"));
  expect(lookAt([], 0, "Asia/Tokyo")).toBeUndefined();
});
