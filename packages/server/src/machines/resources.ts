import { statfs } from "node:fs/promises";
import { availableParallelism, homedir, loadavg, totalmem } from "node:os";

import { Effect, Schema } from "effect";

const Bytes = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const Resources = Schema.Struct({
  room: Schema.Int,
  processors: Schema.Int,
  load: Schema.Finite,
  memory: Schema.Struct({ free: Bytes, total: Bytes }),
  disk: Schema.Struct({ free: Bytes }),
});
export type Resources = typeof Resources.Type;

export const resources = Effect.fnUntraced(function* (room: number) {
  const { bavail, bsize } = yield* Effect.promise(() => statfs(homedir()));
  const [load = 0] = loadavg();

  return {
    room,
    processors: availableParallelism(),
    load,
    memory: { free: process.availableMemory(), total: totalmem() },
    disk: { free: bavail * bsize },
  };
});
