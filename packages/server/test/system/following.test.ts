import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import type { Page } from "playwright-core";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const lines = Array.from({ length: 13 }, (_, n) => `Packing ${n + 1}`).join("\n");

const ask = async (page: Page, answers: number) => {
  await page.getByRole("textbox", { name: "Write to Lumkin" }).fill(lines);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByText("Noted.", { exact: true }).nth(answers).waitFor();
};

const leftBelow = (page: Page) =>
  page
    .locator(".scroller")
    .evaluate(({ scrollHeight, clientHeight, scrollTop }) =>
      Math.round(scrollHeight - clientHeight - scrollTop),
    );

const painted = (page: Page) =>
  page.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))");

const moveALine = async (page: Page) => {
  for (const longer of ["first", "last"]) {
    await page.locator(".you").evaluateAll((messages, longer) => {
      for (const [place, message] of [
        ["first", messages.at(0)],
        ["last", messages.at(-1)],
      ] as const) {
        message?.setAttribute("style", `padding-bottom: ${place === longer ? 60 : 20}px`);
      }
    }, longer);
    await painted(page);
  }
};

it.live("stays at the latest message when lines above it move", ({ expect }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      { id: "answer", match: {}, reply: [{ type: "text", text: "Noted." }] },
    ]);
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const page = yield* signedUpPage(directory, url, emulator.url);

    yield* Effect.promise(async () => {
      await page.setViewportSize({ width: 390, height: 700 });
      for (const answers of [0, 1, 2, 3]) {
        await ask(page, answers);
      }
      await page.reload();
      await page.getByText("Noted.", { exact: true }).nth(3).waitFor();

      await expect.poll(() => leftBelow(page)).toBe(0);
      await moveALine(page);
      expect(await leftBelow(page)).toBe(0);

      await ask(page, 4);
      await expect.poll(() => leftBelow(page)).toBe(0);

      const third = page.locator(".you").nth(2);
      await third.evaluate((message) => message.scrollIntoView({ block: "start" }));
      await page.locator(".jump.shown").waitFor();
      const before = await third.boundingBox();
      await moveALine(page);
      expect((await third.boundingBox())?.y).toBeCloseTo(before?.y ?? Number.NaN, 0);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
