import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Start } from "#transcription/local/program.ts";
import { firstAnswer } from "./program.ts";

it.live("brings the engine it transcribes with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const said = yield* firstAnswer<Answer>("transcribe", {
      directory,
      detector: `${directory}/missing.gguf`,
      transcriber: `${directory}/missing.gguf`,
    } satisfies Start);

    expect(said).toMatchObject({
      type: "failed",
      message: expect.stringContaining("missing.gguf"),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
