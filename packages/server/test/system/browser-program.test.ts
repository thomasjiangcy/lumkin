import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startBrowser } from "#browser/running.ts";
import { command } from "./lumkin.ts";

it.live("brings what it opens web pages with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const stopped = yield* Effect.flip(
      startBrowser(command(["browser"]), {
        type: "own",
        launch: {
          runtime: directory,
          executable: `${directory}/missing-browser`,
          folder: directory,
          alsoReach: [],
        },
      }),
    );

    expect(stopped).toMatchObject({
      _tag: "Stopped",
      message: expect.stringContaining("missing-browser"),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
