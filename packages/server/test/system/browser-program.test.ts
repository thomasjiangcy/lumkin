import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Start } from "#browser/program.ts";
import { firstAnswer } from "./program.ts";

it.live("brings what it opens web pages with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const said = yield* firstAnswer<Answer>("browser", {
      launch: {
        runtime: directory,
        executable: `${directory}/missing-browser`,
        folder: directory,
        alsoReach: [],
      },
    } satisfies Start);

    expect(said).toMatchObject({
      type: "failed",
      message: expect.stringContaining("missing-browser"),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
