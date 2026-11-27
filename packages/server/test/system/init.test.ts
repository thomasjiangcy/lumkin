import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { run } from "./lumkin.ts";

const link = /^https:\/\/lumkin\.example\.com\/setup#[A-Za-z0-9_-]{43}\n$/;

it.live("prints only a one-time link on stdout", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const init = yield* run(["init"], {
      LUMKIN_DATA_DIR: yield* fs.makeTempDirectoryScoped(),
      LUMKIN_URL: "https://lumkin.example.com",
    });

    expect(init.code).toBe(0);
    expect(init.stdout).toMatch(link);
    expect(init.stderr).toContain("Open this link within 15 minutes");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("exits with 1, saying why, without a usable LUMKIN_URL", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    // Each start costs a few hundred milliseconds, so they run at once.
    const [missing, insecure] = yield* Effect.all(
      [
        run(["init"], { LUMKIN_DATA_DIR: directory }),
        run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: "http://lumkin.example.com" }),
      ],
      { concurrency: "unbounded" },
    );

    expect([missing.code, missing.stdout]).toEqual([1, ""]);
    expect(missing.stderr).toContain("LUMKIN_URL");
    expect([insecure.code, insecure.stdout]).toEqual([1, ""]);
    expect(insecure.stderr).toContain("It must start with https://, or http:// for localhost.");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
