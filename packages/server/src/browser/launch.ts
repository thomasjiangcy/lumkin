import { createRequire } from "node:module";
import { join } from "node:path";
import * as sea from "node:sea";

import { type Duration, Effect } from "effect";
import type * as Playwright from "playwright-core";

import { unpacked } from "#unpacked.ts";
import { children, familyMemory } from "./family-memory.ts";

export type Installed = {
  readonly runtime: string;
  readonly executable: string | undefined;
  readonly folder: string;
  readonly display?: string;
  readonly mostMemory?: number;
};

const mostMemoryBesideLumkin = 1_000_000_000;

export const load = async (runtime: string): Promise<typeof Playwright> =>
  sea.isSea()
    ? createRequire(join(await unpacked(runtime, "playwright"), "package.json"))(
        "./node_modules/playwright-core/index.js",
      )
    : await import("playwright-core");

export const launch = async (
  { runtime, executable, folder, display, mostMemory = mostMemoryBesideLumkin }: Installed,
  args: ReadonlyArray<string>,
  proxy?: string,
) => {
  process.env["TMPDIR"] = folder;
  if (display !== undefined) {
    process.env["DISPLAY"] = display;
  }
  const { chromium } = await load(runtime);
  const browser = await chromium.launch({
    headless: display === undefined,
    ...(executable === undefined ? {} : { executablePath: executable }),
    ...(proxy === undefined ? {} : { proxy: { server: proxy } }),
    chromiumSandbox: true,
    args: [...args, "--js-flags=--max-old-space-size=512"],
  });
  const processes = await children(process.pid);

  return {
    browser,
    overMemory: (every: Duration.Input) =>
      Effect.promise(() => familyMemory(processes)).pipe(
        Effect.delay(every),
        Effect.repeat({ until: (bytes) => bytes > mostMemory }),
      ),
  };
};
