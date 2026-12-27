import {
  Context,
  Data,
  type Duration,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Schedule,
  Semaphore,
} from "effect";

import { startProgram } from "#programs.ts";
import { runtime } from "#unpacked.ts";
import { EmbeddingModel } from "./model.ts";
import type { Answer, Ask, Start } from "./program.ts";

export class NotEmbedded extends Data.TaggedError("NotEmbedded") {}

type Embed = (
  texts: ReadonlyArray<string>,
) => Effect.Effect<ReadonlyArray<Float32Array>, NotEmbedded>;

export class Embedding extends Context.Service<Embedding, { readonly embed: Embed }>()(
  "lumkin/embedding/Embedding",
) {
  static readonly layerRetrying = (wait: Duration.Input) =>
    Layer.effect(
      Embedding,
      Effect.gen(function* () {
        const directory = yield* runtime;
        const { files } = yield* EmbeddingModel;
        const wanted = yield* Latch.make();
        const notReady: Embed = () => Effect.andThen(wanted.open, Effect.fail(new NotEmbedded()));
        let embed = notReady;

        const run = Effect.gen(function* () {
          const { ask, stopped } = yield* startProgram<Start, Ask, Answer>("embed", {
            directory,
            ...(yield* files),
          });
          const scope = yield* Effect.scope;
          const oneAtATime = yield* Semaphore.make(1);

          yield* Effect.acquireRelease(
            Effect.sync(() => {
              embed = Effect.fnUntraced(function* (texts) {
                const asked = yield* ask({ texts }).pipe(
                  (vectors) => oneAtATime.withPermit(vectors),
                  Effect.forkIn(scope),
                );
                const answered = yield* Fiber.await(asked);

                return Exit.isSuccess(answered) && answered.value.type === "embedded"
                  ? answered.value.vectors
                  : yield* new NotEmbedded();
              });
            }),
            () =>
              Effect.sync(() => {
                embed = notReady;
              }),
          );

          return yield* stopped;
        }).pipe(Effect.scoped);

        yield* run.pipe(
          Effect.tapError(({ message }) =>
            Effect.logWarning(`The embedding model isn't running: ${message}`),
          ),
          Effect.retry(Schedule.spaced(wait)),
          (running) => wanted.whenOpen(running),
          Effect.forkScoped,
        );

        return {
          embed: Effect.fn("embedding.embed")((texts: ReadonlyArray<string>) => embed(texts)),
        };
      }),
    );

  static readonly layer = Embedding.layerRetrying("10 minutes");
}
