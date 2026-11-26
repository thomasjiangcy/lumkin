import { expect, it } from "@effect/vitest";

import { maxBytes, maxLines, preview } from "./spill.ts";

const numbered = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

it("leaves a result that fits alone", () => {
  expect(preview(`${numbered(maxLines)}\n`)).toBeUndefined();
  expect(preview("x".repeat(maxBytes))).toBeUndefined();
});

it("keeps the first and last lines of a result with too many", () => {
  const shown = preview(numbered(maxLines + 1));

  expect(shown).toMatchObject({ first: 1001, last: 1001, lines: 2001 });
  expect(shown?.head.split("\n").at(-1)).toBe("line 1000");
  expect(shown?.tail.split("\n")[0]).toBe("line 1002");
});

it("keeps about half the bytes from each end of a result too large", () => {
  const line = "x".repeat(999);
  const shown = preview(Array.from({ length: 100 }, () => line).join("\n"));

  // 25 lines of 1,000 bytes with their line breaks fit in each half.
  expect(shown).toMatchObject({ first: 26, last: 75, lines: 100, bytes: 99_999 });
});

it("shows the start and end of a line too long to show whole", () => {
  const shown = preview(`${"é".repeat(maxBytes)}${"x".repeat(10)}`);

  expect(shown).toMatchObject({ first: 1, last: 1, lines: 1 });
  // Two bytes a character, so half the limit holds that many halves, with no broken character.
  expect(shown?.head).toBe(`${"é".repeat(maxBytes / 4)}…`);
  expect(shown?.tail).toBe(`…${"é".repeat(maxBytes / 4 - 5)}${"x".repeat(10)}`);
});
