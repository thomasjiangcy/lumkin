import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Effect, Layer } from "effect";

import { Embedding } from "#embedding/embedding.ts";
import { EmbeddingModel, published } from "#embedding/model.ts";

export const cached = (name: string) =>
  fileURLToPath(new URL(`../../../node_modules/.cache/lumkin/embedding/${name}`, import.meta.url));

export const here = Object.values(published).every(({ name }) => existsSync(cached(name)));

const nowhere = "data:,";

export const NotDownloaded = EmbeddingModel.layerFrom({
  weights: { ...published.weights, url: nowhere },
  tokenizer: { ...published.tokenizer, url: nowhere },
  tokenizerConfig: { ...published.tokenizerConfig, url: nowhere },
});

export const linkedIn = (folder: string) =>
  Effect.promise(async () => {
    const models = join(
      folder,
      "runtime/embedding-models",
      published.weights.checksum.slice(0, 12),
    );

    await mkdir(models, { recursive: true });
    for (const { name } of Object.values(published)) {
      await symlink(cached(name), join(models, name));
    }
  });

export const WithoutModel = Embedding.layer.pipe(Layer.provide(NotDownloaded));
