import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Schedule } from "effect";

import { startProgram } from "#programs.ts";
import { Embedding } from "./embedding.ts";
import { EmbeddingModel, published } from "./model.ts";
import type { Answer, Start } from "./program.ts";

const cached = (name: string) =>
  fileURLToPath(
    new URL(`../../../../node_modules/.cache/lumkin/embedding/${name}`, import.meta.url),
  );
const here = Object.values(published).every(({ name }) => existsSync(cached(name)));

const newFolder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "lumkin-embed-"))),
  (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
);

const inFolder = (folder: string) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }));

const notModel = "Not a model";
const wrongFile = {
  url: `data:text/plain,${encodeURIComponent(notModel)}`,
  checksum: createHash("sha256").update(notModel).digest("hex"),
  size: notModel.length,
};
const NotModel = EmbeddingModel.layerFrom({
  weights: { ...wrongFile, name: "weights" },
  tokenizer: { ...wrongFile, name: "tokenizer" },
  tokenizerConfig: { ...wrongFile, name: "tokenizer-config" },
});

const nowhere = "data:,";
const PublishedModel = EmbeddingModel.layerFrom({
  weights: { ...published.weights, url: nowhere },
  tokenizer: { ...published.tokenizer, url: nowhere },
  tokenizerConfig: { ...published.tokenizerConfig, url: nowhere },
});

const linkedIn = (folder: string) =>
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

const running = Effect.promise(() =>
  promisify(execFile)("pgrep", ["-P", String(process.pid), "-f", "main.ts embed"]).then(
    ({ stdout }) => stdout.trim().split("\n").map(Number),
    () => [],
  ),
);

const similarity = (one: Float32Array, other: Float32Array) =>
  one.reduce((sum, value, index) => sum + value * (other[index] ?? 0), 0);

describe("embedding text", { concurrent: false }, () => {
  it.live("says it can't when the model doesn't work, without making anyone wait", () =>
    Effect.gen(function* () {
      const { embed } = yield* Embedding;

      expect(yield* Effect.flip(embed(["Hello"]))).toMatchObject({ _tag: "NotEmbedded" });
    }).pipe(
      Effect.provide(
        Layer.unwrap(
          Effect.map(newFolder, (folder) =>
            Embedding.layer.pipe(Layer.provide(NotModel), Layer.provide(inFolder(folder))),
          ),
        ),
      ),
    ),
  );

  it.live.skipIf(!here)("finds what is close in meaning, and comes back after it is killed", () =>
    Effect.gen(function* () {
      const { embed } = yield* Embedding;
      const whenReady = (texts: ReadonlyArray<string>) =>
        embed(texts).pipe(Effect.retry(Schedule.spaced("50 millis")));
      const [question, near, far] = yield* whenReady([
        "What should we cook for Erin tonight?",
        "Erin is allergic to peanuts. Matters when choosing food.",
        "The car's insurance renews in March.",
      ]);

      if (question === undefined || near === undefined || far === undefined) {
        throw new Error("Expected three vectors");
      }
      expect(question).toHaveLength(384);
      expect(similarity(question, question)).toBeCloseTo(1, 5);
      expect(similarity(question, near)).toBeGreaterThan(similarity(question, far) + 0.1);

      const long = "We might go to Osaka in spring. ".repeat(2000);
      yield* embed([long]).pipe(Effect.timeoutOption("1 milli"));
      expect((yield* embed(["What should we cook for Erin tonight?"]))[0]).toEqual(question);

      const [first = 0] = yield* running;
      process.kill(first, "SIGKILL");
      yield* Effect.sleep("50 millis");
      expect(yield* Effect.flip(embed(["Hello"]))).toMatchObject({ _tag: "NotEmbedded" });

      yield* whenReady(["Hello"]);
      expect(yield* running).not.toEqual([first]);
    }).pipe(
      Effect.provide(
        Layer.unwrap(
          Effect.gen(function* () {
            const folder = yield* newFolder;

            yield* linkedIn(folder);

            return Embedding.layerRetrying("200 millis").pipe(
              Layer.provide(PublishedModel),
              Layer.provide(inFolder(folder)),
            );
          }),
        ),
      ),
      Effect.andThen(running),
      Effect.map((left) => expect(left).toEqual([])),
    ),
  );

  it.live.skipIf(!here)("counts as stopped once it fails to answer", () =>
    Effect.gen(function* () {
      const directory = yield* newFolder;
      const { ask, stopped } = yield* startProgram<Start, { readonly texts: number }, Answer>(
        "embed",
        {
          directory,
          weights: cached(published.weights.name),
          tokenizer: cached(published.tokenizer.name),
          tokenizerConfig: cached(published.tokenizerConfig.name),
        },
      );

      expect(yield* Effect.flip(ask({ texts: 1 }))).toMatchObject({ _tag: "Stopped" });
      expect(yield* Effect.flip(stopped)).toMatchObject({ _tag: "Stopped" });
    }).pipe(Effect.scoped),
  );
});
