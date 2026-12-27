import { mkdir } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";

import { Context, Data, Effect, Layer } from "effect";

import { hasRoomFor } from "#disk.ts";
import { downloader, type Wanted } from "#downloads.ts";
import { runtime } from "#unpacked.ts";
import type { ModelFiles } from "./program.ts";

type Published = Readonly<Record<keyof ModelFiles, Wanted>>;

const bekko =
  "https://huggingface.co/hotchpotch/bekko-embedding-v1-a25m/resolve/44f0b8af0f487acd0ccf1a7cb7ae7a29a6dfc09c";

export const published: Published = {
  weights: {
    url: `${bekko}/onnx/model.onnx`,
    name: "model.onnx",
    checksum: "d676a3d4f769e63de4bf6778068761eced1721f29b1b6909e94b3f9544e2edd3",
    size: 199_300_251,
  },
  tokenizer: {
    url: `${bekko}/tokenizer.json`,
    name: "tokenizer.json",
    checksum: "8bd47075711f75a143d1b78e01a41cc65c1c591b00d3cfeffc23db07adce1392",
    size: 34_363_442,
  },
  tokenizerConfig: {
    url: `${bekko}/tokenizer_config.json`,
    name: "tokenizer_config.json",
    checksum: "2ee40d1066ac855e1ea38ac422dbe1f3ddf84c9d415e79272adce569668f3de4",
    size: 46_634,
  },
};

export const modelName = `bekko-a25m-${published.weights.checksum.slice(0, 12)}`;

const leastMemory = 1.8 * 1000 ** 3;

export class NoModel extends Data.TaggedError("NoModel")<{ readonly message: string }> {}

export class EmbeddingModel extends Context.Service<
  EmbeddingModel,
  { readonly files: Effect.Effect<ModelFiles, NoModel> }
>()("lumkin/embedding/EmbeddingModel") {
  static readonly layerFrom = ({ weights, tokenizer, tokenizerConfig }: Published) =>
    Layer.effect(
      EmbeddingModel,
      Effect.gen(function* () {
        const directory = join(yield* runtime, "embedding-models");
        const wanted = [weights, tokenizer, tokenizerConfig];
        const { folder, state, finished } = yield* downloader(
          "embedding model",
          weights.checksum.slice(0, 12),
          wanted,
          directory,
        );
        const fits = Effect.gen(function* () {
          yield* Effect.promise(() => mkdir(directory, { recursive: true }));

          return (
            totalmem() >= leastMemory &&
            (yield* hasRoomFor(
              directory,
              wanted.reduce((sum, { size }) => sum + size, 0),
            ))
          );
        });

        return {
          files: Effect.gen(function* () {
            if ((yield* state)._tag !== "Ready" && !(yield* fits)) {
              return yield* new NoModel({ message: "It doesn't fit on this server" });
            }
            const download = yield* finished("embedding");

            if (download._tag === "Failed") {
              return yield* new NoModel(download);
            }

            return {
              weights: join(folder, weights.name),
              tokenizer: join(folder, tokenizer.name),
              tokenizerConfig: join(folder, tokenizerConfig.name),
            };
          }),
        };
      }),
    );

  static readonly layer = EmbeddingModel.layerFrom(published);
}
