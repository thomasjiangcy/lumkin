import { expect, it } from "@effect/vitest";

import { joinedAt, type Word } from "./joined.ts";

const spoken = (from: number, words: string): Array<Word> =>
  words.split(" ").map((word, index) => ({
    word: ` ${word}`,
    start: from + index,
    end: from + index + 0.9,
  }));

const text = (words: ReadonlyArray<Word>) => words.map(({ word }) => word).join("");

it("joins two parts on what both heard, and not on what either misheard at its edge", () => {
  const before = spoken(90, "we walked past the hotel. Then we had lunch by the clean");
  const after = spoken(94, "tell, then we had lunch by the clinic this morning");

  expect(text(joinedAt(before, after, 98, 5))).toBe(
    " we walked past the hotel. Then we had lunch by the clinic this morning",
  );
});

it("tells the same words said twice apart by when they were said", () => {
  const before = spoken(90, "again and again and again and again and");
  const after = spoken(94, "again and again and again and again");

  expect(text(joinedAt(before, after, 97, 4))).toBe(
    " again and again and again and again and again and again",
  );
});

it("goes by time when the parts have no words in common", () => {
  expect(text(joinedAt(spoken(90, "one two three"), spoken(98, "four five"), 95, 5))).toBe(
    " one two three four five",
  );
  expect(text(joinedAt([], spoken(100, "four"), 95, 5))).toBe(" four");
  expect(text(joinedAt(spoken(90, "one"), [], 95, 5))).toBe(" one");
});
