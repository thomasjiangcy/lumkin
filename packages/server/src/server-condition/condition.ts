import { Effect } from "effect";

import { dataDirectory } from "#data-directory.ts";
import { diskLeft } from "#disk.ts";
import { memoryLeft } from "#memory.ts";

export interface Left {
  readonly free: number;
  readonly total: number;
}

export interface Condition {
  readonly disk: Left;
  readonly memory: Left | null;
}

const gigabyte = 1000 ** 3;

export const lowDisk = ({ total }: Left) => Math.min(5 * gigabyte, Math.max(gigabyte, total / 10));

export const lowMemory = ({ total }: Left) => Math.min(gigabyte / 2, total / 10);

export const serverCondition = Effect.gen(function* () {
  return { disk: yield* diskLeft(yield* dataDirectory), memory: memoryLeft() };
});

export const written = (bytes: number) =>
  bytes < gigabyte
    ? `${Math.round(bytes / 1000 ** 2)} MB`
    : `${Number((bytes / gigabyte).toFixed(1))} GB`;
