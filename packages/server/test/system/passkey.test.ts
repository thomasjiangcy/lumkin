import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { addingDevice, newPage, signedUpPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

it.live("signs a browser in from the link it prints, and refuses before there's an owner", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(addingDevice)],
      { concurrency: "unbounded" },
    );
    const settings = { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url };
    const early = yield* run(["passkey"], settings);
    expect([early.code, early.stdout]).toEqual([1, ""]);
    expect(early.stderr).toContain("Run lumkin init first.");

    const [other] = yield* Effect.all([newPage, signedUpPage(directory, url, model.url)], {
      concurrency: "unbounded",
    });
    const [made, unknown] = yield* Effect.all(
      [run(["passkey"], settings), run(["passkey", "Nobody"], settings)],
      { concurrency: "unbounded" },
    );
    expect([unknown.code, unknown.stdout]).toEqual([1, ""]);
    expect(unknown.stderr).toContain("doesn't know anyone called Nobody");
    expect(made.code).toBe(0);
    expect(made.stdout).toMatch(/\/add-device#[A-Za-z0-9_-]{43}\n$/);
    expect(made.stderr).toContain("Open this link within 15 minutes");

    yield* Effect.promise(async () => {
      await other.goto(made.stdout.trim());
      await other.getByRole("button", { name: "Create a passkey" }).click();
      await other.waitForURL(`${url}/`);
      await other.getByRole("textbox", { name: "Write to Lumkin" }).waitFor();
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
