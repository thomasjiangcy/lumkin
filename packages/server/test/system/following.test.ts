import { randomUUID } from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { SqlClient } from "effect/sql";
import type { Page } from "playwright-core";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { inDatabase, serve } from "./lumkin.ts";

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

const addTurns = (directory: string, from: number, to: number) =>
  inDatabase(
    directory,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [main] = yield* sql<{ id: string }>`select id from threads where main is not null`;
      const rows = Array.from({ length: to - from + 1 }, (_, index) => from + index).flatMap(
        (turn) => [
          {
            type: "input",
            data: {
              queueId: randomUUID(),
              authorId: randomUUID(),
              receivedAt: turn,
              content: [{ type: "text", text: `Turn ${turn} of many` }],
            },
          },
          { type: turnFinished, data: { reason: "done" } },
        ],
      );

      yield* Effect.forEach(
        rows,
        ({ type, data }) =>
          sql`insert into events ${sql.insert({
            id: randomUUID(),
            thread_id: main?.id ?? "",
            type,
            data: JSON.stringify(data),
            created_at: 0,
          })}`,
      );
    }),
  );

const scrollToStart = (page: Page) =>
  page.locator(".scroller").evaluate((scroller) => {
    scroller.scrollTop = 0;
  });

it.live("keeps only the latest turns once back at them, and after many came in", ({ expect }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const emulator = yield* startEmulator([
      { id: "answer", match: {}, reply: [{ type: "text", text: "Noted." }] },
    ]);
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const page = yield* signedUpPage(directory, url, emulator.url);
    const yours = page.locator(".you");
    const turn = (number: number) => page.getByText(`Turn ${number} of many`);
    const readBack = () =>
      expect
        .poll(async () => {
          await scrollToStart(page);
          return turn(1).count();
        })
        .toBe(1);

    yield* Effect.promise(async () => {
      await page.setViewportSize({ width: 390, height: 700 });
      await page.getByText("What's been on your mind lately?").waitFor();
    });
    yield* addTurns(directory, 1, 120);
    yield* Effect.promise(async () => {
      await page.reload();
      await turn(120).waitFor();
      expect(await yours.count()).toBe(50);

      await readBack();
      expect(await yours.count()).toBe(120);
      await page.getByRole("button", { name: "Jump to latest" }).click();
      await page.locator(".jump:not(.shown)").waitFor({ state: "attached" });
      await expect.poll(() => yours.count()).toBe(50);
      await expect.poll(() => leftBelow(page)).toBe(0);

      await ask(page, 0);
    });
    yield* addTurns(directory, 121, 200);
    yield* Effect.promise(async () => {
      const readAgain: Array<string> = [];
      page.on("request", (request) => {
        if (request.url().endsWith("/threads/main/events")) {
          readAgain.push(request.url());
        }
      });
      await ask(page, 0);
      await turn(200).waitFor();
      await expect.poll(() => turn(149).count()).toBe(0);
      expect(readAgain).toEqual([]);
      await expect.poll(() => leftBelow(page)).toBe(0);
      expect(await page.getByText("Packing 13").count()).toBe(1);

      await readBack();
      expect(await page.getByText("Packing 13").count()).toBe(2);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
