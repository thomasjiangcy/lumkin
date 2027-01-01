import { Data, Duration, Effect, Stream } from "effect";

import type { Worn } from "@lumkin/api/appearance.ts";
import { upload } from "#files/uploads.ts";
import { startProgram } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import type { Drawing } from "./drawing.ts";
import type { Answer, Ask, Start } from "./dressing-program.ts";

export class CantWear extends Data.TaggedError("CantWear")<{ readonly message: string }> {}

const longest = Duration.seconds(30);

const keep = (picture: Uint8Array | null) =>
  picture === null
    ? Effect.succeed(null)
    : Effect.map(upload(Stream.make(picture), "image/png"), ({ hash }) => hash);

export const dress = Effect.fn("appearance.dress")(function* (drawings: ReadonlyArray<Drawing>) {
  const answer = yield* Effect.gen(function* () {
    const { ask } = yield* startProgram<Start, Ask, Answer>("dress", {
      directory: yield* runtime,
    });

    return yield* ask({ drawings });
  }).pipe(
    Effect.scoped,
    Effect.timeout(longest),
    Effect.tapError(({ message }) => Effect.logWarning(`Couldn't draw clothes: ${message}`)),
    Effect.catchTags({
      Stopped: () => new CantWear({ message: "That took too much to draw. Make it simpler." }),
      TimeoutError: () => new CantWear({ message: "That took too long to draw. Make it simpler." }),
    }),
  );

  if (answer.type === "ready") {
    return yield* new CantWear({ message: "It couldn't be drawn. Try again." });
  }
  if (answer.type === "refused") {
    return yield* new CantWear({ message: answer.problems.join("\n") });
  }

  return yield* Effect.all({
    behind: keep(answer.layers.behind),
    markings: keep(answer.layers.markings),
    front: keep(answer.layers.front),
  }) satisfies Effect.Effect<Worn, unknown, unknown>;
});
