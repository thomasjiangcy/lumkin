import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startBrowser } from "#browser/running.ts";
import { lumkin } from "#programs.ts";

const whileThere = `
  file=$1
  shift
  (cat <&3 & while [ -e "$file" ]; do sleep 0.05; done; kill $!) 3<&0 | "$@"
`;

it.live("ends once nobody can ask it anything, even if what started it is still there", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    const asking = `${folder}/asking`;
    yield* fs.writeFileString(asking, "");
    const { act } = yield* startBrowser(
      ["/bin/sh", "-c", whileThere, "sh", asking, ...lumkin("browser")],
      { type: "own", launch: { runtime: folder, executable: undefined, folder, alsoReach: [] } },
    );

    const ask = act({ page: "p1", steps: [] });

    expect((yield* ask).seen).toEqual({ type: "not-open" });
    yield* fs.remove(asking);

    expect(yield* Effect.flip(Effect.forever(ask))).toMatchObject({
      message: "It stopped with 137",
      signal: "SIGKILL",
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
