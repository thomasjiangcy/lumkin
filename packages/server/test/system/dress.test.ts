import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Ask, Start } from "#appearance/dressing-program.ts";
import { straw } from "../integration/clothes.ts";
import { answerTo } from "./program.ts";

it.live("brings what it draws clothes with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const said = yield* answerTo<Answer>(
      "dress",
      { directory: yield* fs.makeTempDirectoryScoped() } satisfies Start,
      { drawings: [straw] } satisfies Ask,
    );

    expect(said).toMatchObject({
      type: "dressed",
      layers: { behind: null, markings: null, front: expect.any(Uint8Array) },
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
