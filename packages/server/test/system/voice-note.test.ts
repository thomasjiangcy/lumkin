import { createHash, randomUUID } from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { SqlClient } from "effect/sql";

import { startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { inDatabase, run, serve } from "./lumkin.ts";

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
  "plays a voice note on the page",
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
              JSON.stringify({ content: [{ type: "file", hash }] }),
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
      yield* inDatabase(
        directory,
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            insert into events (id, thread_id, type, data, created_at)
            select ${randomUUID()}, thread_id, type, json_set(
              data,
              '$.queueId', ${randomUUID()},
              '$.content[0].voiceNote', json('{"seconds":2}')
            ), created_at
            from events where type = 'input'
          `,
        ),
      );

      yield* Effect.promise(async () => {
        await page.reload();
        const note = page.getByRole("group", { name: "Voice note, 0:02" });

        await note.getByRole("button", { name: "Play" }).click();
        await note.getByRole("button", { name: "Pause" }).waitFor();
        await note.getByText("0:01", { exact: true }).waitFor();
        await note.getByRole("button", { name: "Play" }).waitFor();
        await note.getByText("0:02", { exact: true }).waitFor();
        expect(await note.getByText("Couldn't play this.").count()).toBe(0);
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
