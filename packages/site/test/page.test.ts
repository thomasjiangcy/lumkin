import { join } from "node:path";

import { type BrowserContextOptions, chromium, type Page } from "playwright-core";
import { expect, it } from "vitest";
import { preview } from "vite";

const opened = async (
  work: (page: Page, url: string) => Promise<void>,
  options: BrowserContextOptions = {},
) => {
  const server = await preview({
    root: join(import.meta.dirname, ".."),
    logLevel: "warn",
    preview: { host: "127.0.0.1", port: 0 },
  });
  const url = server.resolvedUrls?.local[0] ?? "";
  const browser = await chromium.launch();

  try {
    const page = await browser.newPage(options);
    const errors: Array<string> = [];
    page.on("pageerror", ({ message }) => errors.push(message));
    await page.goto(url);
    await work(page, url);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await server.close();
  }
};

it("copies one line that links to the setup guide it serves", () =>
  opened(
    async (page, url) => {
      await page.click("#copy");
      await page.getByText("Copied").waitFor({ state: "attached" });

      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toBe("Help me set up Lumkin: curl https://heylumkin.com/setup.md");

      const guide = await fetch(new URL("setup.md", url));
      expect(guide.headers.get("content-type")).toContain("text/markdown");
      expect(await guide.text()).toMatch(/^# /);
    },
    { permissions: ["clipboard-read", "clipboard-write"] },
  ));

it("serves the guide for moving Lumkin to an account of its own", () =>
  opened(async (_page, url) => {
    const guide = await fetch(new URL("own-account.md", url));
    expect(guide.headers.get("content-type")).toContain("text/markdown");
    expect(await guide.text()).toMatch(/^# /);
  }));

it("selects the line when the browser won't copy it", () =>
  opened(async (page) => {
    await page.evaluate(() => Reflect.deleteProperty(Navigator.prototype, "clipboard"));
    await page.click("#copy");

    const selected = await page.evaluate(() => getSelection()?.toString().replace(/\s+/g, " "));
    expect(selected).toBe("Help me set up Lumkin: curl https://heylumkin.com/setup.md");
  }));

it("keeps the theme someone picked", () =>
  opened(
    async (page) => {
      const theme = () => page.evaluate(() => document.documentElement.dataset["theme"]);

      await page.click("#theme");
      expect(await theme()).toBe("light");
      await page.reload();
      expect(await theme()).toBe("light");
    },
    { colorScheme: "dark" },
  ));

it("plays the family's chat, and Lumkin's answer", () =>
  opened(async (page) => {
    await page.locator(".said.shown", { hasText: "Who can get Leo on Tuesday?" }).waitFor();
    await page.locator(".said.shown", { hasText: "Not me, I’m at work" }).waitFor();
    await page.locator("#reply.shown", { hasText: "Gran said she’s free on Tuesdays." }).waitFor();
  }));

it("opens GitHub in a new tab", () =>
  opened(async (page, url) => {
    await page.context().route("https://github.com/**", (route) => route.abort());
    const [tab] = await Promise.all([page.waitForEvent("popup"), page.click("nav a")]);

    expect(tab).toBeDefined();
    expect(page.url()).toBe(url);
  }));
