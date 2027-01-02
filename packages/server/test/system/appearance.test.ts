import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { straw, stripes, wings } from "../integration/clothes.ts";
import { calls, startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

it.live("takes a new name and colour while its owner watches, and keeps them", ({ expect }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      {
        id: "change",
        match: { textContains: "Be green, and called Ember.", hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "appearance__update",
            arguments: { name: "Ember", colour: "#3f8f5b" },
          },
        ],
      },
      { id: "answer", match: {}, reply: [{ type: "text", text: "How do I look?" }] },
    ]);
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const page = yield* signedUpPage(directory, url, emulator.url);

    yield* Effect.promise(async () => {
      const top = page.locator(".thread.main > .who");
      const colour = () =>
        page.evaluate("getComputedStyle(document.querySelector('.who .outer')).fill");

      await expect.poll(() => top.getAttribute("aria-label")).toBe("Lumkin");
      expect(await colour()).toBe("rgb(217, 113, 77)");

      await page
        .getByRole("textbox", { name: "Write to Lumkin" })
        .fill("Be green, and called Ember.");
      await page.getByRole("button", { name: "Send" }).click();
      await page.getByText("How do I look?").waitFor();

      await expect.poll(() => top.getAttribute("aria-label")).toBe("Ember");
      await expect.poll(colour).toBe("rgb(63, 143, 91)");
      await page.getByRole("textbox", { name: "Write to Ember" }).waitFor();

      await page.reload({ waitUntil: "commit" });
      await page.locator("html[style*='#3f8f5b']").waitFor();
      await expect.poll(() => top.getAttribute("aria-label")).toBe("Ember");

      await page.getByRole("textbox", { name: "Write to Ember" }).fill("Lovely.");
      await page.getByRole("button", { name: "Send" }).click();
      await page.getByText("How do I look?").nth(1).waitFor();
    });
    expect(JSON.stringify((yield* calls(emulator.url)).at(-1))).toContain(
      "The owner named you Ember",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("moves at rest, and looks down while you type", ({ expect }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([]);
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const page = yield* signedUpPage(directory, url, emulator.url);

    yield* Effect.promise(async () => {
      const shape = () => page.locator(".who .outer").getAttribute("d");
      const gaze = async () => {
        const moved = await page.locator(".who .eyes").getAttribute("transform");

        return Number(moved?.match(/^translate\(\S+ (\S+)\)/)?.[1]);
      };

      const first = await shape();
      await expect.poll(shape).not.toBe(first);
      for (const part of ["outer", "heart", "eyes"]) {
        await page.locator(`.who .${part}`).waitFor({ timeout: 5000 });
      }

      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Book a table");
      await expect.poll(gaze).toBeGreaterThan(18.7);

      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect.poll(gaze).toBe(18);
      const still = await shape();
      await page.waitForTimeout(300);
      expect(await shape()).toBe(still);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("wears what it draws, and takes it off", ({ expect }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const changes = (id: string, words: string, args: object) => ({
      id,
      match: { textContains: words, hasToolResult: false },
      reply: [{ type: "tool_call", name: "appearance__update", arguments: args }],
    });
    const emulator = yield* startEmulator([
      changes("undress", "Take it all off.", { wear: [] }),
      changes("dress", "Dress up.", { draw: [wings, stripes, straw] }),
      { id: "answer", match: {}, reply: [{ type: "text", text: "How do I look?" }] },
    ]);
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const page = yield* signedUpPage(directory, url, emulator.url);

    yield* Effect.promise(async () => {
      const clothes = page.locator(".thread.main > .who .clothes");
      const say = async (words: string) => {
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill(words);
        await page.getByRole("button", { name: "Send" }).click();
      };
      const pictures = async () => {
        const links = await clothes.evaluateAll((all) =>
          all.map((one) => one.getAttribute("href")),
        );
        const got = await Promise.all(links.map((link) => page.request.get(`${url}${link}`)));

        return got.map((answer) => answer.headers()["content-type"]);
      };

      await say("Dress up.");
      await clothes.nth(2).waitFor();
      expect(await pictures()).toEqual(["image/png", "image/png", "image/png"]);

      await page.reload();
      await clothes.nth(2).waitFor();

      await say("Take it all off.");
      await clothes.first().waitFor({ state: "detached" });
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
