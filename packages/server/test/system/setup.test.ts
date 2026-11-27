import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

it.live("makes the owner's passkey from the link init prints, once", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    // Lumkin needs a model to start, though this never asks it anything.
    const lumkin = serve({
      LUMKIN_DATA_DIR: directory,
      LUMKIN_MODEL: "openai/gpt-x",
      OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
    });
    // Starting each takes a while, so they start at once.
    const [{ url }, page] = yield* Effect.all([lumkin, newPage], { concurrency: "unbounded" });
    const link = (yield* run(["init"], {
      LUMKIN_DATA_DIR: directory,
      LUMKIN_URL: url,
    })).stdout.trim();
    const createPasskey = Effect.promise(async () => {
      // From the setup page itself, a link that differs only after # wouldn't load it again.
      await page.goto("about:blank");
      await page.goto(link);
      await page.getByRole("button", { name: "Create a passkey" }).click();

      const status = page.getByRole("status");
      // Until the page has heard back.
      await status.filter({ hasNotText: "Create a passkey to become" }).waitFor();

      return status.textContent();
    });

    expect(yield* createPasskey).toBe("Done. You're Lumkin's owner.");
    // The token is out of the address bar and history.
    expect(page.url()).toBe(`${url}/setup`);
    expect(yield* createPasskey).toBe(
      "This link doesn't work. It may have expired or been used. Run lumkin init for a new one.",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
