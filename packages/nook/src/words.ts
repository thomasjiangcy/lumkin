export type Words = {
  readonly close: string;
  readonly undo: string;
  readonly broke: string;
  readonly retry: string;
  readonly noAnswer: string;
};

let current: Words = { close: "", undo: "", broke: "", retry: "", noAnswer: "" };

export const words = () => current;

export const setWords = (chosen: Words) => {
  current = chosen;
};
