import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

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
