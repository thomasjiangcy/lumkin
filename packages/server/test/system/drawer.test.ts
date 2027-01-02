import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const connecting = [
  {
    id: "connect",
    match: { hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "settings__connect",
        arguments: { service: "google", message: "Connect google?" },
      },
    ],
  },
  { id: "wait", match: {}, reply: [{ type: "text", text: "Go ahead." }] },
];

const watchDrawer = `
  window.tops = [];
  const look = () => {
    const dialog = document.querySelector("dialog");
    if (dialog !== null && getComputedStyle(dialog).visibility === "visible") {
      tops.push(dialog.querySelector(".drawer").getBoundingClientRect().top);
      window.scrolled = Math.max(window.scrolled ?? 0, dialog.scrollTop);
    }
    requestAnimationFrame(look);
  };
  look();
`;

const settled = `
  Promise.all(
    document.querySelector("dialog").getAnimations({ subtree: true }).map(({ finished }) => finished),
  ).then(() => undefined)
`;

it.live("brings a drawer up from the bottom, and takes it back down", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(connecting)],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    yield* Effect.promise(async () => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const tops = () => page.evaluate<Array<number>>("tops.splice(0)");
      const bottom = page.viewportSize()?.height ?? Number.NaN;
      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Connect Google.");
      await button("Send").click();
      await page.getByText("Go ahead.", { exact: true }).waitFor();
      await page.evaluate(watchDrawer);

      await button("Connect Google").click();
      await page.getByRole("dialog").waitFor();
      await page.evaluate(settled);
      const up = await tops();
      expect(await page.evaluate("scrolled")).toBe(0);
      expect(up[0]).toBeGreaterThan(bottom - 50);
      expect(up).toEqual(up.toSorted((a, b) => b - a));

      await button("Close").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const down = await tops();
      expect(down.at(-1)).toBeGreaterThan(bottom - 50);
      expect(down).toEqual(down.toSorted((a, b) => a - b));
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
