import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Ask, Start } from "#pictures/program.ts";
import { answerTo } from "./program.ts";

const dot = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

it.live("brings what it shrinks pictures with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const said = yield* answerTo<Answer>(
      "shrink",
      { directory: yield* fs.makeTempDirectoryScoped() } satisfies Start,
      { picture: dot, longestSide: 100 } satisfies Ask,
    );

    expect(said).toMatchObject({ type: "shrunk" });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
