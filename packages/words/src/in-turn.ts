import type { Words } from "./en.ts";

export const inTurn = (words: Words, ...sentences: ReadonlyArray<string | null>) =>
  sentences
    .filter((sentence) => sentence !== null)
    .reduce((first, second) => words.sentences({ first, second }));
