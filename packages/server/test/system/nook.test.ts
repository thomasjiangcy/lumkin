import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Ask, Start } from "#nooks/program.ts";
import { answerTo } from "./program.ts";

it.live("runs a nook's function", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const start = { file: `${directory}/data.db` } satisfies Start;
    const ask = {
      type: "call",
      call: {
        program: `exports.sum = query({ description: "Adds", input: {} }, (_, { db }) => db.all("select 1 + 2 as sum"));`,
        called: { name: "sum", kind: "query", description: "Adds", input: { type: "object" } },
        input: {},
        caller: { id: "ana", name: "", through: "page" },
        today: "2026-12-28",
      },
    } satisfies Ask;

    expect(yield* answerTo<Answer>("nook", start, ask)).toEqual({
      type: "returned",
      json: '[{"sum":3}]',
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
