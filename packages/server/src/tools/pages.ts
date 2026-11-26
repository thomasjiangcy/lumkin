import { Effect, Schema, Stream } from "effect";

// Under what is spilled, so a page always reaches the model whole.
const pageBytes = 40_000;
const pageLines = 1_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const sizeOf = (text: string) => encoder.encode(text).length;

// Cutting bytes can split a character, which then decodes as U+FFFD and is dropped.

/** The start of a line, cut to `bytes` and marked with "…" when cut. */
export const cutLine = (line: string, bytes: number) =>
  sizeOf(line) <= bytes
    ? line
    : `${decoder.decode(encoder.encode(line).subarray(0, bytes)).replace(/\uFFFD$/, "")}…`;

/** The end of a line, cut to `bytes` and marked with "…" when cut. */
export const cutLineEnd = (line: string, bytes: number) => {
  const encoded = encoder.encode(line);

  return encoded.length <= bytes
    ? line
    : `…${decoder.decode(encoded.subarray(encoded.length - bytes)).replace(/^\uFFFD/, "")}`;
};

/** Arguments for reading part of a text, a page at a time. */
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
  /** The line after the page, if there is more. */
  readonly next: number | undefined;
};

/**
 * Lines from `offset`, up to `limit` and about 40 KB. Stops reading once it has them. A line too
 * long for a page shows its start.
 */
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

/** The page's lines, then where it ends when there is more. */
export const formatPage = ({ lines, next }: Page, offset = 1) => {
  if (lines.length === 0) {
    return offset === 1 ? "[Empty.]" : `[Nothing from line ${offset}: there are fewer lines.]`;
  }

  const shown = lines.join("\n");

  return next === undefined
    ? shown
    : `${shown}\n[Lines ${offset}–${next - 1} shown. More from offset ${next}.]`;
};
