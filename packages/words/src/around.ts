export const gap = "\uFFFC";

export const around = <Part>(message: string, part: Part): ReadonlyArray<string | Part> =>
  message.split(gap).flatMap((text, index) => (index === 0 ? [text] : [part, text]));
