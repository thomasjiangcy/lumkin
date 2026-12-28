export type Words = {
  readonly close: string;
  readonly undo: string;
  readonly broke: string;
  readonly retry: string;
  readonly noAnswer: string;
  readonly checkThis: string;
};

let current: Words = { close: "", undo: "", broke: "", retry: "", noAnswer: "", checkThis: "" };

export const words = () => current;

export const setWords = (chosen: Words) => {
  current = chosen;
};
