import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { calls, startEmulator } from "../integration/emulator.ts";
import { connectOpenAi, newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

it.live("writes first once a model is connected, and knows what it said", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      { id: "lunch", match: {}, reply: [{ type: "text", text: "When is it?" }] },
    ]);
    const [{ url }, page] = yield* Effect.all([serve({ LUMKIN_DATA_DIR: directory }), newPage], {
      concurrency: "unbounded",
    });
    const setup = (yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })).stdout;

    yield* Effect.promise(async () => {
      await page.goto(setup.trim());
      await page.getByRole("button", { name: "Create a passkey" }).click();
      await page.getByRole("button", { name: "OpenAI ChatGPT plan or API key" }).click();
      await page.getByRole("button", { name: "Or use an OpenAI API key" }).click();
      await page.getByRole("textbox", { name: "API key" }).fill("test");
      await page.getByRole("button", { name: "Connect", exact: true }).click();
      await page.getByText("What's been on your mind lately?").waitFor();
      await page.getByText("Which provider should Lumkin use?").waitFor({ state: "detached" });

      await connectOpenAi(page, `${emulator.url}/v1`);
      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Lunch with Mum.");
      await page.getByRole("button", { name: "Send" }).click();
      await page.getByText("When is it?").waitFor();
      expect(await page.getByText("What's been on your mind lately?").count()).toBe(1);
    });

    expect(JSON.stringify(yield* calls(emulator.url))).toContain(
      "What's been on your mind lately?",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
