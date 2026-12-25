import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Schedule } from "effect";

import { startProgram } from "#programs.ts";
import { cached, here, linkedIn, NotDownloaded } from "../../test/embedding-model.ts";
import { Embedding } from "./embedding.ts";
import { EmbeddingModel, published } from "./model.ts";
import type { Answer, Start } from "./program.ts";
import { similarity } from "./vectors.ts";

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

const running = Effect.promise(() =>
  promisify(execFile)("pgrep", ["-P", String(process.pid), "-f", "main.ts embed"]).then(
    ({ stdout }) => stdout.trim().split("\n").map(Number),
    () => [],
  ),
);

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
              Layer.provide(NotDownloaded),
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
