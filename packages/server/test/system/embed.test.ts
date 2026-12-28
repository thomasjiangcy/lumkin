import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Start } from "#embedding/program.ts";
import { firstAnswer } from "./program.ts";

it.live("brings the engine it embeds with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const said = yield* firstAnswer<Answer>("embed", {
      directory,
      weights: `${directory}/missing.onnx`,
      tokenizer: `${directory}/missing.json`,
      tokenizerConfig: `${directory}/missing.json`,
    } satisfies Start);

    expect(said).toMatchObject({
      type: "failed",
      message: expect.stringContaining("missing.onnx"),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
