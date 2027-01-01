import { execFile } from "node:child_process";
import { isDeepStrictEqual, promisify } from "node:util";

import type * as Playwright from "playwright-core";

import type { PageSize } from "@lumkin/api/live.ts";

const run = promisify(execFile);
const output = "screen";

export const noPage = "about:blank";
export const largestScreen = 1920;
export const usualScreen = { width: 1280, height: 900 };

const smallestPage = 320;
const sharp = 2;

export type Shape = PageSize & { readonly density: number };

const even = (length: number) => Math.floor(length / 2) * 2;

export const shapeFor = ({ width, height }: PageSize): Shape => {
  const density = Math.max(width, height) * sharp <= largestScreen ? sharp : 1;
  const fitted = (length: number) =>
    even(Math.min(largestScreen / density, Math.max(smallestPage, length)));

  return { width: fitted(width), height: fitted(height), density };
};

const resize = async (display: string, width: number, height: number) => {
  const xrandr = (...args: ReadonlyArray<string>) => run("xrandr", ["-display", display, ...args]);
  const mode = `${width}x${height}`;
  const timings = [0, width, 0, 0, width, height, 0, 0, height].map(String);

  await xrandr("--newmode", mode, ...timings).catch(() => undefined);
  await xrandr("--addmode", output, mode).catch(() => undefined);
  await xrandr("--output", output, "--mode", mode);
};

const fillScreen = async (session: Playwright.CDPSession) => {
  const { windowId, bounds } = await session.send("Browser.getWindowForTarget");

  if (bounds.windowState !== "fullscreen") {
    await session.send("Browser.setWindowBounds", {
      windowId,
      bounds: { windowState: "fullscreen" },
    });
  }
};

export const screenOn = (display: string) => {
  const sessions = new WeakMap<Playwright.Page, Promise<Playwright.CDPSession>>();
  let shape: Shape | undefined;

  const sessionOf = (page: Playwright.Page) => {
    const session = sessions.get(page) ?? page.context().newCDPSession(page);

    sessions.set(page, session);

    return session;
  };

  const fit = async (page: Playwright.Page) => {
    const session = await sessionOf(page);

    await fillScreen(session);
    await session.send("Emulation.setScrollbarsHidden", { hidden: shape !== undefined });
    await (shape === undefined
      ? session.send("Emulation.clearDeviceMetricsOverride")
      : session.send("Emulation.setDeviceMetricsOverride", {
          width: shape.width,
          height: shape.height,
          deviceScaleFactor: shape.density,
          scale: shape.density,
          mobile: false,
          dontSetVisibleSize: true,
        }));
  };

  const change = async (next: Shape | undefined, pages: ReadonlyArray<Playwright.Page>) => {
    if (next !== undefined && isDeepStrictEqual(next, shape)) {
      return;
    }
    const { width, height, density } = next ?? { ...usualScreen, density: 1 };

    await resize(display, width * density, height * density);
    shape = next;
    await Promise.all(pages.map(fit));
  };

  return {
    canGoBack: async (page: Playwright.Page) => {
      const session = await sessionOf(page);
      const { currentIndex, entries } = await session.send("Page.getNavigationHistory");
      const before = entries[currentIndex - 1];

      return before !== undefined && before.url !== noPage;
    },
    density: () => shape?.density ?? 1,
    putInFront: async (page: Playwright.Page) => {
      await fit(page);
      await page.bringToFront();
    },
    shapeTo: (size: PageSize, pages: ReadonlyArray<Playwright.Page>) =>
      change(shapeFor(size), pages),
    asUsual: (pages: ReadonlyArray<Playwright.Page>) => change(undefined, pages),
  };
};
