import { existsSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { alreadyDownloaded } from "../integration/backups/restic-program.ts";
import { calls, startEmulator } from "../integration/emulator.ts";
import { startObjectStore } from "../integration/files/object-store.ts";
import { signedUpPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

it.live(
  "backs up to a bucket from a card, with a recovery code that brings it all back",
  ({ expect }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const [data, fresh] = yield* Effect.all([
        Effect.map(fs.makeTempDirectoryScoped(), (folder) => realpathSync(folder)),
        Effect.map(fs.makeTempDirectoryScoped(), (folder) => realpathSync(folder)),
      ]);

      alreadyDownloaded(data);
      alreadyDownloaded(fresh);
      const [store, emulator, server] = yield* Effect.all(
        [
          startObjectStore,
          startEmulator([
            {
              id: "asks",
              times: 1,
              match: { textContains: "Back everything up" },
              reply: [
                {
                  type: "tool_call",
                  name: "settings__connect",
                  arguments: { service: "backups", message: "Set up backups?" },
                },
              ],
            },
            { id: "reply", match: {}, reply: [{ type: "text", text: "It's on the card." }] },
          ]),
          serve({ LUMKIN_DATA_DIR: data }),
        ],
        { concurrency: "unbounded" },
      );
      renameSync(store.folder, join(dirname(store.folder), "backup"));
      const page = yield* signedUpPage(data, server.url, emulator.url);

      const code = yield* Effect.promise(async () => {
        const button = (name: string) => page.getByRole("button", { name, exact: true });

        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Back everything up.");
        await button("Send").click();
        await button("Back up Lumkin").click();
        await page.getByPlaceholder("Address").fill(store.address);
        await page.getByPlaceholder("Bucket").fill("backup");
        await page.getByPlaceholder("Access key ID").fill("test-key");
        await page.getByPlaceholder("Secret access key").fill("test-secret");
        await button("Connect").click();

        const download = page.waitForEvent("download");

        await page.getByRole("link", { name: "Save as a file" }).click();
        const file = await download;
        const code = readFileSync(await file.path(), "utf8");

        expect(file.suggestedFilename()).toBe("Lumkin recovery code.txt");
        expect(await page.locator(".command code").textContent()).toBe(code);
        expect(existsSync(join(dirname(store.folder), "backup/lumkin-backup"))).toBe(false);

        await button("I've saved it").click();
        await page.getByText("Turned on backups", { exact: true }).waitFor();
        await expect
          .poll(() => page.evaluate(async () => (await fetch("/connections/backups")).json()), {
            timeout: 20_000,
          })
          .toMatchObject({ on: { name: "backup", safeUpTo: expect.any(Number), trouble: null } });

        return code;
      });

      expect(JSON.stringify(yield* calls(emulator.url))).not.toContain("test-secret");
      expect(JSON.stringify(yield* calls(emulator.url))).not.toContain(code);
      yield* server.stop;

      const restored = yield* run(["restore", "--stopped"], { LUMKIN_DATA_DIR: fresh }, code);

      expect(restored).toMatchObject({ code: 0, stderr: "" });
      expect(existsSync(join(fresh, "control.db"))).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
