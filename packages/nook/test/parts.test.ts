import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";

import { transformSync } from "esbuild";
import {
  type BrowserContextOptions,
  chromium,
  type FrameLocator,
  type Locator,
  type Page,
} from "playwright-core";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");

const { code } = transformSync(read("list.tsx").replace("../src/nook.ts", "nook"), {
  loader: "tsx",
  format: "cjs",
  jsx: "automatic",
  jsxImportSource: "preact",
});
const { code: travelling } = transformSync(read("../src/travel.ts"), {
  loader: "ts",
  format: "iife",
  globalName: "Travel",
});
const { plus, x, "chevron-right": chevron } = JSON.parse(read("../dist/icons.json"));
const icons = JSON.stringify({ plus, x, "chevron-right": chevron });

const frame = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>:root{--sans:sans-serif;--display:sans-serif;--head-weight:600;--head-space:0;--corner:1rem;
--corner-control:.75rem;--corner-add:999px;--bg:#fff;--ink:#111;--ink-2:#555;--surface:#fff;--line:#ddd;
--accent:#2f6b4f;--on-accent:#fff;--tint:#dfeee6;--on-tint:#123;--danger:#a11;--field:#fff;--recessed:#eee}</style>
<style>${read("../dist/base.css")}</style><body>
<script>${read("../dist/parts.js")}</script>
<script>Nook.open({ icons: ${icons},
  words: { close: "Close", undo: "Undo", broke: "Something went wrong.", retry: "Try again", noAnswer: "No answer.", checkThis: "Check this." },
  page: (require, exports) => { const module = { exports }; ${code}; exports.default = module.exports.default; } });</script>`;

const host = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style>
<iframe sandbox="allow-scripts allow-forms" src="/frame"></iframe>
<script>${travelling}</script>
<script>
  const travelling = Travel.travel();
  let next = 1;
  const nook = document.querySelector("iframe");
  const lumkin = { items: [], calls: [], broke: [], refuse: undefined, field: undefined, wait: 0,
    add(title) { this.items = [...this.items, { id: next++, title, done: false }]; } };
  for (let count = Number(new URLSearchParams(location.search).get("items")); count > 0; count--) lumkin.add("Item " + next);
  const functions = {
    items: () => lumkin.items,
    add: ({ title }) => { lumkin.add(title); },
    tick: ({ id, done }) => { lumkin.items = lumkin.items.map((item) => item.id === id ? { ...item, done } : item); },
    remove: ({ id }) => { lumkin.items = lumkin.items.filter((item) => item.id !== id); },
  };
  const say = (message) => nook.contentWindow.postMessage(message, "*");
  const route = () => say({ type: "route", path: location.pathname });
  lumkin.changed = () => say({ type: "changed" });
  addEventListener("popstate", route);
  addEventListener("message", async ({ data }) => {
    if (data.type === "ready") route();
    if (data.type === "broke") lumkin.broke.push(data.message);
    if (data.type === "go") { travelling.go(data.path); route(); }
    if (data.type === "hold" || data.type === "release") travelling[data.type]();
    if (data.type === "call") {
      lumkin.calls.push(data.name);
      if (data.name !== "items") await new Promise((done) => setTimeout(done, lumkin.wait));
      const run = functions[data.name];
      const message = run === undefined ? "There's no " + data.name : data.name === "items" ? undefined : lumkin.refuse;
      if (message !== undefined) return say({ type: "refused", id: data.id, message, field: lumkin.field });
      const value = run(data.input);
      say({ type: "returned", id: data.id, value });
      if (data.name !== "items") lumkin.changed();
    }
  });
</script>`;

const opened = async (
  work: (page: Page, nook: FrameLocator) => Promise<void>,
  { path = "/", ...options }: BrowserContextOptions & { readonly path?: string } = {},
) => {
  const server = createServer((request, response) => {
    response.setHeader("content-type", "text/html");
    response.end(request.url === "/frame" ? frame : host);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port }: Pick<AddressInfo, "port"> = Object(server.address());
  const browser = await chromium.launch();

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, ...options });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(`http://127.0.0.1:${port}${path}`);
    await work(page, page.frameLocator("iframe"));
  } finally {
    await browser.close();
    server.close();
  }
};

const addingTo = async (nook: FrameLocator) => {
  await nook.getByRole("button", { name: "Add" }).click();

  const dialog = nook.getByRole("dialog", { name: "Add an item" });

  await dialog.waitFor();

  return dialog;
};

it("goes back to where you were on the page", () =>
  opened(
    async (page, nook) => {
      const last = nook.getByRole("listitem").filter({ hasText: "Item 40" });
      await last.scrollIntoViewIfNeeded();
      const left = await nook.locator("html").evaluate((html) => html.scrollTop);
      expect(left).toBeGreaterThan(500);
      await last.getByRole("button", { name: "Open" }).click();
      await nook.getByRole("heading", { name: "Item 40" }).waitFor();
      expect(new URL(page.url()).pathname).toBe("/items/40");
      expect(await nook.locator("html").evaluate((html) => html.scrollTop)).toBe(0);

      await page.goBack();
      await nook.getByRole("heading", { name: "Things" }).waitFor();
      await nook.locator("html").evaluate(
        (html, left) =>
          new Promise<void>((done) => {
            const look = () =>
              html.scrollTop === left
                ? done()
                : html.ownerDocument.defaultView?.requestAnimationFrame(look);
            look();
          }),
        left,
      );
    },
    { path: "/?items=40" },
  ));

it("opens straight on a page inside, and shows which section it's in", () =>
  opened(
    async (_, nook) => {
      await nook.getByRole("heading", { name: "Item 2" }).waitFor();
      const current = nook.locator("[aria-current=page]");
      expect(await current.allTextContents()).toEqual(["List"]);
    },
    { path: "/items/2?items=3" },
  ));

it("keeps what you've typed when the data changes", () =>
  opened(async (page, nook) => {
    const dialog = await addingTo(nook);
    await dialog.getByLabel("Name").fill("Milk");
    await page.evaluate("lumkin.add('Bread'); lumkin.changed()");
    await nook.getByText("Bread", { exact: true }).waitFor();
    expect(await dialog.getByLabel("Name").inputValue()).toBe("Milk");
  }));

it("doesn't lose what you've typed to a tap beside the dialog", () =>
  opened(async (page, nook) => {
    const dialog = await addingTo(nook);
    await page.mouse.click(195, 20);
    await dialog.waitFor({ state: "hidden" });

    await addingTo(nook);
    await dialog.getByLabel("Name").fill("Milk");
    await page.mouse.click(195, 20);
    expect(await dialog.getByLabel("Name").inputValue()).toBe("Milk");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }));

it("saves once however often you tap", () =>
  opened(async (page, nook) => {
    await page.evaluate("lumkin.wait = 300");
    const dialog = await addingTo(nook);
    await dialog.getByLabel("Name").fill("Milk");
    await dialog.getByRole("button", { name: "Save" }).evaluate((save) => {
      if (save instanceof HTMLElement) {
        save.click();
        save.click();
      }
    });
    await dialog.getByLabel("Name").press("Enter");
    await dialog.waitFor({ state: "hidden" });
    expect(await page.evaluate("lumkin.calls.filter((name) => name === 'add').length")).toBe(1);
    expect(await nook.getByRole("listitem").count()).toBe(1);
  }));

it("keeps the form when saving fails, and says why", () =>
  opened(async (page, nook) => {
    await page.evaluate("lumkin.refuse = 'You already have that.'");
    const dialog = await addingTo(nook);
    await dialog.getByLabel("Name").fill("Milk");
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.getByText("You already have that.").waitFor();
    expect(await dialog.getByLabel("Name").inputValue()).toBe("Milk");

    expect(await nook.locator(":focus").textContent()).toBe("Save");

    await page.evaluate("lumkin.refuse = undefined");
    await dialog.getByRole("button", { name: "Save" }).click();
    await dialog.waitFor({ state: "hidden" });
    await nook.getByText("Milk", { exact: true }).waitFor();
  }));

it("forgets what you typed when it's opened for something else", () =>
  opened(
    async (page, nook) => {
      const name = nook.getByLabel("New name");
      await nook.getByRole("button", { name: "Edit Item 1" }).click();
      await name.fill("Typed for 1");
      await page.keyboard.press("Escape");
      await nook.getByRole("button", { name: "Edit Item 2" }).click();
      expect(await name.inputValue()).toBe("Item 2");
    },
    { path: "/?items=2" },
  ));

it("shows a problem that isn't about one field, and names a group of choices", () =>
  opened(
    async (_, nook) => {
      await nook.getByRole("button", { name: "Edit Item 1" }).click();
      await nook.getByRole("button", { name: "Change" }).click();
      await nook.getByText("It's too much altogether").waitFor();
      const mood = nook.getByRole("group", { name: "Mood" });
      await mood.getByText("Bad").click();
      expect(await mood.getByRole("radio", { name: "Bad", exact: true }).isChecked()).toBe(true);
      expect(await mood.getByRole("radio", { name: "Good", exact: true }).isChecked()).toBe(false);
    },
    { path: "/?items=2" },
  ));

it("takes a tick back when it can't be saved, and says why", () =>
  opened(
    async (page, nook) => {
      await page.evaluate("lumkin.refuse = 'It is locked.'");
      await nook.getByRole("checkbox", { name: "Item 1" }).click();
      await nook.getByText("It is locked.").waitFor();
      expect(await nook.getByRole("checkbox", { name: "Item 1" }).isChecked()).toBe(false);
    },
    { path: "/?items=1" },
  ));

it("doesn't count a tap on the section you're in as going somewhere", () =>
  opened(
    async (page, nook) => {
      await nook.getByRole("button", { name: "Open" }).first().click();
      await nook.getByRole("heading", { name: "Item 1" }).waitFor();
      await nook.getByRole("button", { name: "List", exact: true }).click();
      await nook.getByRole("heading", { name: "Things" }).waitFor();
      await nook.getByRole("button", { name: "List", exact: true }).click();
      await page.goBack();
      await nook.getByRole("heading", { name: "Item 1" }).waitFor();
    },
    { path: "/?items=1" },
  ));

it("lets you tap a button inside a row", () =>
  opened(
    async (_, nook) => {
      await nook.getByRole("button", { name: "About" }).click();
      await nook.getByText("About Item 1").waitFor();
      expect(await nook.getByRole("checkbox", { checked: true }).count()).toBe(0);
    },
    { path: "/?items=1" },
  ));

it("points at the field that needs something", () =>
  opened(async (_, nook) => {
    const dialog = await addingTo(nook);
    await dialog.getByRole("button", { name: "Save" }).click();
    const name = dialog.getByRole("textbox", { name: "Name", description: "Give it a name" });
    await name.waitFor();
    expect(await name.evaluate((input) => input === document.activeElement)).toBe(true);
    await name.fill("M");
    await dialog.getByText("Give it a name").waitFor({ state: "hidden" });
  }));

it("moves the focus into a dialog, and back when it closes", ({ expect }) =>
  opened(async (page, nook) => {
    await nook.getByRole("button", { name: "Add" }).focus();
    await page.keyboard.press("Enter");
    const dialog = nook.getByRole("dialog");
    await dialog.waitFor();
    await expect
      .poll(() => dialog.evaluate((each) => each.contains(document.activeElement)))
      .toBe(true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    expect(await nook.locator(":focus").textContent()).toBe("Add");
  }));

it("offers to undo, and does", () =>
  opened(
    async (_, nook) => {
      await nook.getByRole("button", { name: "Open" }).first().click();
      await nook.getByRole("button", { name: "Remove" }).click();
      await nook.getByText("Nothing yet").waitFor();
      await nook.getByRole("button", { name: "Undo" }).click();
      await nook.getByText("Item 1", { exact: true }).waitFor();
    },
    { path: "/?items=1" },
  ));

it("keeps the undo clear of the button that adds", () =>
  opened(
    async (_, nook) => {
      await nook.getByRole("button", { name: "About" }).click();
      const said = await nook.getByRole("status").locator("div").boundingBox();
      const add = await nook.getByRole("button", { name: "Add", exact: true }).boundingBox();
      expect((said?.y ?? 780) + (said?.height ?? 0)).toBeLessThan(add?.y ?? 0);
    },
    { path: "/?items=1" },
  ));

it("shows which field doesn't fit in plain words", () =>
  opened(async (page, nook) => {
    await page.evaluate("lumkin.refuse = 'It doesn\\'t fit at size'; lumkin.field = 'size'");
    const dialog = await addingTo(nook);
    await dialog.getByLabel("Name").fill("Milk");
    await dialog.getByRole("button", { name: "Save" }).click();
    const size = dialog.getByRole("combobox", { name: "Size", description: "Check this." });
    await size.waitFor();
    expect(await size.evaluate((input) => input === document.activeElement)).toBe(true);
    expect(await nook.getByText("at size").count()).toBe(0);
  }));

it("shows why a form can't be saved even when it's longer than the screen", ({ expect }) =>
  opened(
    async (page, nook) => {
      await page.evaluate("lumkin.refuse = 'You already have that.'");
      const dialog = await addingTo(nook);
      await dialog.getByLabel("Name").fill("Milk");
      await dialog.getByRole("button", { name: "Save" }).click();
      const said = dialog.getByText("You already have that.");
      await expect
        .poll(() =>
          said.evaluate((each) => {
            const { bottom } = each.getBoundingClientRect();
            return bottom <= innerHeight;
          }),
        )
        .toBe(true);
    },
    { viewport: { width: 320, height: 260 } },
  ));

it("closes a dialog when they go back, and stays where they were", () =>
  opened(
    async (page, nook) => {
      await nook.getByRole("button", { name: "Open" }).click();
      await nook.getByRole("button", { name: "List", exact: true }).click();
      await nook.getByRole("heading", { name: "Things" }).waitFor();
      const dialog = await addingTo(nook);
      await page.goBack();
      await dialog.waitFor({ state: "hidden" });
      expect(new URL(page.url()).pathname).toBe("/");

      await addingTo(nook);
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.waitForFunction("history.state !== 'held'");
      await page.goBack();
      await nook.getByRole("heading", { name: "Item 1" }).waitFor();
    },
    { path: "/?items=1" },
  ));

it("ticks from anywhere on the row", () =>
  opened(
    async (_, nook) => {
      const row = nook.getByRole("listitem").filter({ hasText: "Item 2" });
      await row.click({ position: { x: 150, y: 20 } });
      await row.getByRole("checkbox", { checked: true }).waitFor();
      expect(await nook.getByRole("checkbox", { checked: true }).count()).toBe(1);
    },
    { path: "/?items=3" },
  ));

it("says so when it breaks, tells Lumkin why, and can try again", () =>
  opened(async (page, nook) => {
    await nook.getByRole("button", { name: "Broken" }).click();
    await nook.getByText("Something went wrong.").waitFor();
    expect(await page.evaluate("lumkin.broke")).toEqual(["There's no broken"]);

    await page.goBack();
    await nook.getByRole("heading", { name: "Things" }).waitFor();
    await nook.getByRole("button", { name: "Broken" }).click();
    await nook.getByText("Something went wrong.").waitFor();
    await page.evaluate("functions.broken = () => 'Mended'");
    await nook.getByRole("button", { name: "Try again" }).click();
    await nook.getByText("Mended").waitFor();
  }));

it("is big enough to tap", () =>
  opened(
    async (_, nook) => {
      const small = () =>
        nook
          .locator("button:visible,input:visible:not([type=checkbox]),select:visible")
          .evaluateAll((all) =>
            all.flatMap((each) => {
              const { width, height } = each.getBoundingClientRect();

              return width < 40 || height < 40 ? [`${each.outerHTML} ${width}x${height}`] : [];
            }),
          );

      await nook.getByText("Item 1", { exact: true }).waitFor();
      expect(await small()).toEqual([]);
      expect(
        await nook.getByRole("checkbox").evaluate((box) => {
          const { left, top, width, height } = box.getBoundingClientRect();

          return [
            [left - 9, top + height / 2],
            [left + width + 9, top + height / 2],
            [left + width / 2, top - 9],
            [left + width / 2, top + height + 9],
          ].every(([x = 0, y = 0]) => document.elementFromPoint(x, y) === box);
        }),
      ).toBe(true);
      await (await addingTo(nook)).getByLabel("Name").waitFor();
      expect(await small()).toEqual([]);
    },
    { path: "/?items=1" },
  ));

it("slides a dialog away when it's closed, and hides it at once with Escape", ({ expect }) =>
  opened(async (page, nook) => {
    const leaving = (dialog: Locator) =>
      dialog.evaluate((each) => {
        const { transitionDelay } = getComputedStyle(each);

        return { open: each.hasAttribute("open"), for: transitionDelay.split(", ")[1] };
      });
    const dialog = nook.getByRole("dialog", { includeHidden: true, name: "Add an item" });
    await addingTo(nook);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect.poll(() => leaving(dialog)).toMatchObject({ open: false, for: "0.3s" });
    await dialog.waitFor({ state: "hidden" });

    await addingTo(nook);
    await page.keyboard.press("Escape");
    await expect.poll(() => leaving(dialog)).toMatchObject({ open: false, for: "0.001s" });
    await dialog.waitFor({ state: "hidden" });

    await addingTo(nook);
    await page.mouse.click(195, 20);
    await expect.poll(() => leaving(dialog)).toMatchObject({ open: false, for: "0.3s" });
  }));

it("closes nothing with allow-discrete, because Safari hides a dialog at once", () => {
  expect(read("../src/base.css")).not.toContain("allow-discrete");
});

it("doesn't move for people who asked for less motion", () =>
  opened(
    async (_, nook) => {
      const dialog = await addingTo(nook);
      const seconds = await dialog.evaluate((each) => getComputedStyle(each).transitionDuration);
      expect(seconds.split(", ").every((each) => parseFloat(each) <= 0.001)).toBe(true);
    },
    { reducedMotion: "reduce" },
  ));
