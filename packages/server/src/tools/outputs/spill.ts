import { Cause, Effect, Result, Stream } from "effect";

import type { Content } from "@lumkin/api/content.ts";
import { cutLine, cutLineEnd, sizeOf } from "../pages.ts";
import { type OutputKey, OutputStore } from "./outputs.ts";

export const maxBytes = 50_000;
export const maxLines = 2_000;

const encoder = new TextEncoder();

const formatSize = (bytes: number) =>
  bytes < 1_000_000 ? `${Math.round(bytes / 1_000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;

export type Preview = {
  readonly head: string;
  readonly tail: string;
  readonly first: number;
  readonly last: number;
  readonly lines: number;
  readonly bytes: number;
};

export const preview = (text: string): Preview | undefined => {
  const bytes = sizeOf(text);
  const lines = text.split("\n");

  if (text.endsWith("\n")) {
    lines.pop();
  }
  if (bytes <= maxBytes && lines.length <= maxLines) {
    return undefined;
  }

  const take = (indexes: Iterable<number>) => {
    const taken: Array<string> = [];
    let size = 0;

    for (const index of indexes) {
      const line = lines[index] ?? "";

      if (taken.length >= maxLines / 2 || size + sizeOf(line) + 1 > maxBytes / 2) {
        break;
      }
      taken.push(line);
      size += sizeOf(line) + 1;
    }

    return taken;
  };

  const head = take(lines.keys());
  const tail = take(
    Array.from({ length: lines.length - head.length }, (_, offset) => lines.length - 1 - offset),
  ).toReversed();
  const first = head.length + 1;
  const last = lines.length - tail.length;

  return {
    head: head.length > 0 ? head.join("\n") : cutLine(lines[0] ?? "", maxBytes / 2),
    tail: tail.length > 0 ? tail.join("\n") : cutLineEnd(lines.at(-1) ?? "", maxBytes / 2),
    first,
    last,
    lines: lines.length,
    bytes,
  };
};

const textOf = (content: typeof Content.Type) =>
  content.reduce(
    (joined, part) =>
      part.type !== "text"
        ? joined
        : joined === "" || joined.endsWith("\n")
          ? joined + part.text
          : `${joined}\n${part.text}`,
    "",
  );

export const spill = Effect.fn("outputs.spill")(function* (
  key: OutputKey,
  content: typeof Content.Type,
) {
  const text = textOf(content);
  const shown = preview(text);

  yield* Effect.annotateCurrentSpan({
    "output.bytes": sizeOf(text),
    "output.spilled": shown !== undefined,
  });

  if (shown === undefined) {
    return content;
  }

  const store = yield* OutputStore;
  const kept = yield* Effect.result(store.write(key, Stream.make(encoder.encode(text))));
  const where = Result.isSuccess(kept)
    ? `outputs__read with call_id "${key.callId}" and offset ${shown.first} reads them, and outputs__grep searches all of it.`
    : "The full output couldn't be kept.";

  if (Result.isFailure(kept)) {
    yield* Effect.logWarning("Couldn't keep a tool's output", Cause.fail(kept.failure));
  }

  const range =
    shown.first === shown.last ? `line ${shown.first}` : `lines ${shown.first}–${shown.last}`;
  const note = `[${shown.lines} lines, ${formatSize(shown.bytes)} in all. Left out: ${range}. ${where}]`;
  const files = content.filter((part) => part.type !== "text");

  return [{ type: "text", text: `${shown.head}\n${note}\n${shown.tail}` }, ...files] as const;
});
