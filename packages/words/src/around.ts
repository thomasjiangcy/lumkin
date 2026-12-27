export const gap = "\uFFFC";

export const around = <Part>(
  message: string,
  ...parts: ReadonlyArray<Part>
): ReadonlyArray<string | Part> =>
  message.split(gap).flatMap((text, index) => [...parts.slice(index - 1, index), text]);
