import { expect, it } from "vitest";

import { contrast } from "#colours.ts";
import { coloursFrom } from "./colours.ts";

const asked = Array.from({ length: 512 }, (_, index) =>
  [index >> 6, (index >> 3) & 7, index & 7]
    .map((step) =>
      Math.round((step * 255) / 7)
        .toString(16)
        .padStart(2, "0"),
    )
    .join(""),
).map((hex) => `#${hex}`);

const least = (contrasts: ReadonlyArray<number>) => Math.min(...contrasts);

it("keeps the flame visible on the page and on paper, whatever colour is asked for", () => {
  const flames = asked.map((colour) => coloursFrom(colour).flame);

  expect(
    least(flames.flatMap(({ light }) => [contrast(light, "#dbe8ef"), contrast(light, "#f7fafb")])),
  ).toBeGreaterThan(1.8);
  expect(
    least(flames.flatMap(({ dark }) => [contrast(dark, "#222c44"), contrast(dark, "#2c3855")])),
  ).toBeGreaterThan(2.5);
});

it("keeps the eyes clear on the heart", () => {
  expect(
    least(
      asked
        .map(coloursFrom)
        .flatMap(({ eye, heart }) => [
          contrast(eye.light, heart.light),
          contrast(eye.dark, heart.dark),
        ]),
    ),
  ).toBeGreaterThan(7);
});

it("keeps words readable on the tint", () => {
  const tints = asked.map((colour) => coloursFrom(colour).tint);

  expect(
    least([
      ...tints.flatMap(({ light }) => [contrast("#2f4157", light), contrast("#4f6379", light)]),
      ...tints.map(({ dark }) => contrast("#ece9e2", dark)),
    ]),
  ).toBeGreaterThan(4.5);
});

it("keeps the colour that was asked for when it can be seen", () => {
  expect(coloursFrom("#3f8f5b").flame.light).toBe("#3f8f5b");
});
