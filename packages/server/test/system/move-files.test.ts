import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { calls, startEmulator } from "../integration/emulator.ts";
import { startObjectStore } from "../integration/files/object-store.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const keptIn = (folder: string) =>
  (existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: "utf8" }) : []).filter(
    (path) => /[0-9a-f]{64}$/.test(path),
  );

it.live("moves files to a bucket from a card, and deletes the old copies when told to", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const people = join(directory, "people");
    const connect = [
      {
        type: "tool_call",
        name: "settings__connect",
        arguments: { service: "files", message: "Connect files?" },
      },
    ];
    const [store, emulator, { url }] = yield* Effect.all(
      [
        startObjectStore,
        startEmulator([
          {
            id: "asks-to-delete",
            times: 1,
            match: { textContains: "call connect with" },
            reply: connect,
          },
          { id: "asks", times: 1, match: { textContains: "Keep my files" }, reply: connect },
          { id: "reply", match: {}, reply: [{ type: "text", text: "It's on the card." }] },
        ]),
        serve({ LUMKIN_DATA_DIR: directory }),
      ],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, emulator.url);

    yield* Effect.promise(async () => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await page.evaluate(() =>
        fetch("/files", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: "Train tickets",
        }),
      );
      expect(keptIn(people)).toHaveLength(1);

      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Keep my files elsewhere.");
      await button("Send").click();
      await button("Where files are kept").click();
      await page.getByPlaceholder("Address").fill(store.address);
      await page.getByPlaceholder("Bucket").fill("family");
      await page.getByPlaceholder("Access key ID").fill("test-key");
      await page.getByPlaceholder("Secret access key").fill("wrong");
      await button("Connect").click();
      await page.getByText("The bucket didn't accept that key.").waitFor();
      await page.getByPlaceholder("Secret access key").fill("test-secret");
      await button("Connect").click();

      await page.getByText("Moved your files", { exact: true }).waitFor();
      expect(keptIn(store.folder)).toHaveLength(1);
      expect(keptIn(people)).toHaveLength(1);

      await button("Where files are kept").click();
      await page.getByText("Delete the old copies from the server?").waitFor();
      await button("Delete them").click();
      await page.getByText("Deleted the old copies", { exact: true }).waitFor();
      expect(keptIn(people)).toHaveLength(0);
      expect(
        await page.evaluate(
          async (hash) => (await fetch(`/files/${hash}`)).text(),
          createHash("sha256").update("Train tickets").digest("hex"),
        ),
      ).toBe("Train tickets");
    });

    expect(JSON.stringify(yield* calls(emulator.url))).not.toContain("test-secret");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
