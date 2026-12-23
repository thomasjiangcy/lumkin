import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import type { Locator, Page } from "playwright-core";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const lines = (count: number, words: string) =>
  Array.from({ length: count }, (_, n) => `${words} ${n + 1}`).join("\n");

const ask = async (page: Page, words: string, answers: number) => {
  await page.getByRole("textbox", { name: "Write to Lumkin" }).fill(words);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Noted.", { exact: true }).nth(answers).waitFor();
};

const place = async (locator: Locator) => {
  let box = await locator.boundingBox();

  for (let still = 0; still < 10;) {
    await locator.page().waitForTimeout(20);
    const now = await locator.boundingBox();
    still = now?.y === box?.y && now?.height === box?.height ? still + 1 : 0;
    box = now;
  }
  return { top: box?.y ?? Number.NaN, height: box?.height ?? Number.NaN };
};

const watchHeights = `
  window.heights = new Set();
  const painted = new MessageChannel();
  const look = () => {
    for (const words of document.querySelectorAll(".you .words")) {
      if (words.textContent.startsWith("Packing")) {
        heights.add(words.getBoundingClientRect().height);
      }
    }
    requestAnimationFrame(() => painted.port2.postMessage(null));
  };
  painted.port1.onmessage = look;
  look();
`;

it.live("folds your long messages, and keeps your place as they open and close", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      { id: "answer", match: {}, reply: [{ type: "text", text: "Noted." }] },
    ]);
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const page = yield* signedUpPage(directory, url, emulator.url);

    yield* Effect.promise(async () => {
      await page.setViewportSize({ width: 1024, height: 700 });
      const showAll = page.getByRole("button", { name: "Show all" });
      const showLess = page.getByRole("button", { name: "Show less" });
      const message = page.locator(".you").filter({ hasText: "Packing" });
      const words = message.locator(".words");

      await ask(page, lines(13, "Shopping"), 0);
      await ask(page, lines(60, "Packing"), 1);
      await ask(page, lines(13, "Cooking"), 2);
      await ask(page, lines(13, "Cleaning"), 3);
      expect(await showAll.count()).toBe(1);

      await page.addInitScript({ content: watchHeights });
      await page.reload();
      await showAll.waitFor();
      const { height: folded } = await place(words);
      expect(await page.evaluate("[...heights]")).toEqual([folded]);

      await message.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const { top } = await place(message);
      await showAll.click();
      expect((await place(message)).top).toBeCloseTo(top, 0);
      expect((await place(words)).height).toBeCloseTo(folded * 6, 0);

      await showLess.evaluate((element) => element.scrollIntoView({ block: "center" }));
      const less = await place(showLess);
      expect((await place(message)).top).toBeLessThan(0);
      await showLess.click();
      expect((await place(showAll)).top).toBeCloseTo(less.top, 0);
      expect((await place(message)).top).toBeGreaterThan(0);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
