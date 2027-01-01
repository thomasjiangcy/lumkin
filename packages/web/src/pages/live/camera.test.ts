import { expect, it } from "vitest";

import { around, closeScale, filled, isCloser, moved, whole, wholeScale } from "./camera.ts";

const screen = { width: 1280, height: 900 };
const phone = { width: 390, height: 640 };
const laptop = { width: 1400, height: 800 };

it("shows the whole page in the middle", () => {
  expect(whole(phone, screen)).toEqual({
    scale: 390 / 1280,
    x: 0,
    y: (640 - (900 * 390) / 1280) / 2,
  });
});

it("goes close on a phone, and never past the page's edge", () => {
  const { scale, x, y } = around(phone, screen, { x: 640, y: 450 });
  expect(scale).toBe(0.62);
  expect(x).toBeCloseTo(195 - 640 * 0.62);
  expect(y).toBe((640 - 900 * 0.62) / 2);

  expect(around(phone, screen, { x: 0, y: 0 }).x).toBe(0);
  expect(around(phone, screen, { x: 1280, y: 0 }).x).toBeCloseTo(390 - 1280 * 0.62);
});

it("has nothing closer to show where the whole page is easy to read", () => {
  expect(isCloser(closeScale(laptop, screen), wholeScale(laptop, screen))).toBe(false);
  expect(isCloser(closeScale(phone, screen), wholeScale(phone, screen))).toBe(true);
});

it("keeps what's under the fingers there while zooming", () => {
  const from = around(phone, screen, { x: 640, y: 450 });
  const at = { x: 100, y: 300 };
  const to = moved(phone, screen, from, { scale: 1, at });

  expect((at.x - to.x) / to.scale).toBeCloseTo((at.x - from.x) / from.scale);
  expect((at.y - to.y) / to.scale).toBeCloseTo((at.y - from.y) / from.scale);
  expect(moved(phone, screen, from, { scale: 9, at }).scale).toBe(1.6);
  expect(moved(phone, screen, from, { scale: 0.01, at })).toEqual(whole(phone, screen));
});

it("fills the room once they've taken over, and keeps the field they type in above the keyboard", () => {
  const page = { width: 780, height: 1280 };
  const aboveKeyboard = { width: 390, height: 260 };

  expect(filled(phone, page, null)).toEqual({ scale: 0.5, x: 0, y: 0 });
  expect(filled(aboveKeyboard, page, 300)).toEqual({ scale: 0.5, x: 0, y: 0 });
  expect(filled(aboveKeyboard, page, 900)).toEqual({ scale: 0.5, x: 0, y: 260 - 24 - 450 });
  expect(filled(aboveKeyboard, page, 1280).y).toBe(260 - 640);
});
