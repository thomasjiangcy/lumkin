import { spawn } from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { FromProgram } from "#programs.ts";
import type { Answer, Start } from "#transcription/local/program.ts";
import { command } from "./lumkin.ts";

it.live("brings the engine it transcribes with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const said = yield* Effect.callback<FromProgram<Answer>>((resume) => {
      const [file, ...args] = command(["transcribe"]);
      const child = spawn(file, args, {
        env: {},
        serialization: "advanced",
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });

      child.on("message", (message: FromProgram<Answer>) => resume(Effect.succeed(message)));
      child.send({
        directory,
        detector: `${directory}/missing.gguf`,
        transcriber: `${directory}/missing.gguf`,
      } satisfies Start);

      return Effect.sync(() => child.kill("SIGKILL"));
    });

    expect(said).toMatchObject({
      type: "failed",
      message: expect.stringContaining("missing.gguf"),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
