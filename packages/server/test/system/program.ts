import { spawn } from "node:child_process";

import { Effect } from "effect";

import type { FromProgram } from "#programs.ts";
import { command } from "./lumkin.ts";

export const firstAnswer = <Answer extends { readonly type: string }>(
  name: string,
  start: object,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const [file, ...args] = command([name]);

      return spawn(file, args, {
        env: {},
        serialization: "advanced",
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
    }),
    (child) =>
      Effect.callback<FromProgram<Answer>>((resume) => {
        child.on("message", (message: FromProgram<Answer>) => resume(Effect.succeed(message)));
        child.send(start);
      }),
    (child) => Effect.sync(() => child.kill("SIGKILL")),
  );
