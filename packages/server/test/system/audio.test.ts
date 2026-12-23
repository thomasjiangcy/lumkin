import { createHash } from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

const silence = (seconds: number) => {
  const rate = 8000;
  const sound = Buffer.alloc(44 + rate * seconds, 128);

  sound.write("RIFF", 0);
  sound.writeUInt32LE(36 + rate * seconds, 4);
  sound.write("WAVEfmt ", 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(rate, 24);
  sound.writeUInt32LE(rate, 28);
  sound.writeUInt16LE(1, 32);
  sound.writeUInt16LE(8, 34);
  sound.write("data", 36);
  sound.writeUInt32LE(rate * seconds, 40);

  return sound;
};

it.live(
  "plays audio on the page",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sound = silence(2);
      const directory = yield* fs.makeTempDirectoryScoped();
      const emulator = yield* startEmulator([
        { id: "reply", match: {}, reply: [{ type: "text", text: "Got it." }] },
      ]);
      const [{ url }, page] = yield* Effect.all([serve({ LUMKIN_DATA_DIR: directory }), newPage], {
        concurrency: "unbounded",
      });
      const setup = (yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })).stdout;

      yield* Effect.promise(async () => {
        await page.goto(setup.trim());
        await page.getByRole("button", { name: "Create a passkey" }).click();
        await page.getByText("Which provider should Lumkin use?").waitFor();
        await page.evaluate(
          async ({ model, sound, hash }) => {
            const send = (path: string, type: string, body: string | Uint8Array<ArrayBuffer>) =>
              fetch(path, { method: "POST", headers: { "content-type": type }, body });
            const bytes = Uint8Array.from(atob(sound), (character) => character.charCodeAt(0));

            await send("/connections/openai", "application/json", JSON.stringify({ url: model }));
            await send("/files", "audio/wav", bytes);
            await send(
              "/threads/main/messages",
              "application/json",
              JSON.stringify({ content: [{ type: "file", hash, name: "bell.wav" }] }),
            );
          },
          {
            model: `${emulator.url}/v1`,
            sound: sound.toString("base64"),
            hash: createHash("sha256").update(sound).digest("hex"),
          },
        );
        await page.getByText("Got it.", { exact: true }).waitFor();
      });

      yield* Effect.promise(async () => {
        const player = page.getByRole("group", { name: "bell.wav" });

        await player.getByText("0:02", { exact: true }).waitFor();

        await player.getByRole("button", { name: "Play" }).click();
        await player.getByRole("button", { name: "Pause" }).waitFor();
        await player.getByText("0:01", { exact: true }).waitFor();
        await player.getByRole("button", { name: "Play" }).waitFor();
        await player.getByText("0:02", { exact: true }).waitFor();
        expect(await player.getByText("Couldn't play this.").count()).toBe(0);
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
