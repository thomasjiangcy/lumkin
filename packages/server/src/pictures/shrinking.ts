import { Context, Data, Duration, Effect, Semaphore } from "effect";

import { startProgram } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import type { Answer, Ask, Start } from "./program.ts";

export class CantShrink extends Data.TaggedError("CantShrink")<{ readonly message: string }> {}

const longest = Duration.seconds(30);

const OneAtATime = Context.Reference("lumkin/pictures/OneAtATime", {
  defaultValue: () => Semaphore.makeUnsafe(1),
});

export const shrink = Effect.fn("pictures.shrink")(function* (
  picture: Uint8Array,
  longestSide: number,
) {
  const oneAtATime = yield* OneAtATime;

  return yield* Effect.gen(function* () {
    const { ask } = yield* startProgram<Start, Ask, Answer>("shrink", {
      directory: yield* runtime,
    });
    const answer = yield* ask({ picture, longestSide });

    return answer.type === "shrunk"
      ? answer.shrunk
      : yield* new CantShrink({
          message: answer.type === "unreadable" ? answer.why : "It didn't answer",
        });
  }).pipe(
    Effect.scoped,
    Effect.timeout(longest),
    (shrinking) => oneAtATime.withPermit(shrinking),
    Effect.catchTags({
      ConfigError: ({ message }) => new CantShrink({ message }),
      Stopped: ({ message }) => new CantShrink({ message }),
      TimeoutError: ({ message }) => new CantShrink({ message }),
    }),
  );
});
