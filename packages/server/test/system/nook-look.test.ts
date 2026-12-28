import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import type { Answer, Start } from "#nooks/looking-program.ts";
import { firstAnswer } from "./program.ts";

it.live("brings what it opens a nook's page with", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const said = yield* firstAnswer<Answer>("nook-look", {
      runtime: directory,
      executable: `${directory}/missing-browser`,
      folder: directory,
      data: `${directory}/data.db`,
      page: "",
      preview: "",
      measure: "",
      functions: [],
      timeZone: "UTC",
      locale: "en-GB",
      asking: { program: "", caller: { id: "me", name: "", through: "page" }, today: "2026-12-28" },
    } satisfies Start);

    expect(said).toMatchObject({
      type: "failed",
      message: expect.stringContaining("missing-browser"),
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
