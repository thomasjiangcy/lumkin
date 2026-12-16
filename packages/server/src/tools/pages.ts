import { Effect, Schema, Stream } from "effect";

const pageBytes = 40_000;
const pageLines = 1_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const sizeOf = (text: string) => encoder.encode(text).length;

export const cutLine = (line: string, bytes: number) =>
  sizeOf(line) <= bytes
    ? line
    : `${decoder.decode(encoder.encode(line).subarray(0, bytes)).replace(/\uFFFD$/, "")}…`;

export const cutLineEnd = (line: string, bytes: number) => {
  const encoded = encoder.encode(line);

  return encoded.length <= bytes
    ? line
    : `…${decoder.decode(encoded.subarray(encoded.length - bytes)).replace(/^\uFFFD/, "")}`;
};

export const pageArguments = {
  offset: Schema.optionalKey(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
      description: "The line to start at, counting from 1. Default 1.",
    }),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: pageLines })).annotate({
      description: `How many lines to read. Default and most ${pageLines}.`,
    }),
  ),
};

export type Page = {
  readonly lines: ReadonlyArray<string>;
  readonly next: number | undefined;
};

export const readPage = Effect.fnUntraced(function* <E, R>(
  text: Stream.Stream<string, E, R>,
  options: { readonly offset?: number; readonly limit?: number },
) {
  const offset = options.offset ?? 1;
  const limit = options.limit ?? pageLines;
  const lines: Array<string> = [];
  let size = 0;
  let more = false;

  yield* text.pipe(
    Stream.splitLines,
    Stream.drop(offset - 1),
    Stream.runForEachWhile((line) =>
      Effect.sync(() => {
        const shown = cutLine(line, pageBytes);

        if (lines.length >= limit || (lines.length > 0 && size + sizeOf(shown) > pageBytes)) {
          more = true;
          return false;
        }
        lines.push(shown);
        size += sizeOf(shown) + 1;
        return true;
      }),
    ),
  );

  return { lines, next: more ? offset + lines.length : undefined } satisfies Page;
});

export const formatPage = ({ lines, next }: Page, offset = 1) => {
  if (lines.length === 0) {
    return offset === 1 ? "[Empty.]" : `[Nothing from line ${offset}: there are fewer lines.]`;
  }

  const shown = lines.join("\n");

  return next === undefined
    ? shown
    : `${shown}\n[Lines ${offset}–${next - 1} shown. More from offset ${next}.]`;
};
