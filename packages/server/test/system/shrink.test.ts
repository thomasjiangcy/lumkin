import { fileURLToPath } from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Ask, Start } from "#pictures/program.ts";
import { answerTo } from "./program.ts";

const photo = fileURLToPath(new URL("../pictures/quarters-sideways.heic", import.meta.url));

it.live("brings what it opens and shrinks pictures with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const said = yield* answerTo<Answer>(
      "shrink",
      { directory: yield* fs.makeTempDirectoryScoped() } satisfies Start,
      { picture: yield* fs.readFile(photo), longestSide: 100 } satisfies Ask,
    );

    expect(said).toMatchObject({ type: "shrunk", shrunk: { width: 800, height: 1200 } });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
