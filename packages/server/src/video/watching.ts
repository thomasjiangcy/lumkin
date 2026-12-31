import { Context, Data, Duration, Effect, Semaphore } from "effect";

import type { FileError } from "#environment/environment.ts";
import { startProgram } from "#programs.ts";
import type { Answer, Ask, Part, Start } from "./program.ts";

export class CantWatch extends Data.TaggedError("CantWatch")<{ readonly why: string }> {}

export type VideoFile = {
  readonly size: number;
  readonly read: (offset: number, bytesToRead: number) => Effect.Effect<Uint8Array, FileError>;
};

const longest = Duration.minutes(2);
const longestForPreview = Duration.seconds(20);
const longestSide = 1024;

const OneAtATime = Context.Reference("lumkin/video/OneAtATime", {
  defaultValue: () => Semaphore.makeUnsafe(1),
});

export const watch = Effect.fn("video.watch")(function* (
  { size, read }: VideoFile,
  part: Part & { readonly pictures: number; readonly longestSide?: number },
) {
  const oneAtATime = yield* OneAtATime;

  return yield* Effect.gen(function* () {
    const { ask } = yield* startProgram<Start, Ask, Answer>("watch", { size });
    let answer = yield* ask({ do: "watch", longestSide, ...part });

    while (answer.type === "read") {
      answer = yield* ask({ do: "carry-on", bytes: yield* read(answer.from, answer.size) });
    }

    return answer.type === "watched"
      ? answer.watched
      : yield* new CantWatch({
          why: answer.type === "unwatchable" ? answer.why : "couldn't be shown",
        });
  }).pipe(
    Effect.scoped,
    Effect.timeout(longest),
    (watching) => oneAtATime.withPermit(watching),
    Effect.catchTags({
      Stopped: ({ message, signal }) =>
        Effect.andThen(
          Effect.logWarning(`Watching a video stopped: ${message}`),
          new CantWatch({
            why: signal === "SIGKILL" ? "needs too much memory to show" : "couldn't be shown",
          }),
        ),
      TimeoutError: () =>
        new CantWatch({ why: "takes too long to show. Try fewer pictures, or a shorter part" }),
    }),
  );
});

export const firstLook = (file: VideoFile, longestSide: number) =>
  watch(file, { start: 0, end: 2, pictures: 1, longestSide }).pipe(
    Effect.map(({ pictures: [first], width, height }) =>
      first === undefined ? undefined : { jpeg: first.jpeg, width, height },
    ),
    Effect.timeout(longestForPreview),
  );
