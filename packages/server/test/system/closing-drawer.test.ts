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

it.live("slides a drawer away when it's closed, and hides it at once with Escape", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(connecting)],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    yield* Effect.promise(async () => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const secondsToLeave = async (close: () => Promise<void>) => {
        await button("Connect Google").click();
        await page.getByRole("dialog").waitFor();
        await close();
        await page.locator("dialog:not([open])").waitFor({ state: "attached" });

        return page.evaluate<number>(
          "parseFloat(getComputedStyle(document.querySelector('.drawer')).transitionDuration)",
        );
      };
      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Connect Google.");
      await button("Send").click();
      await page.getByText("Go ahead.", { exact: true }).waitFor();

      expect(await secondsToLeave(() => button("Close").click())).toBeGreaterThan(0.1);
      expect(await secondsToLeave(() => page.keyboard.press("Escape"))).toBeLessThan(0.01);
      expect(await secondsToLeave(() => page.mouse.click(5, 5))).toBeGreaterThan(0.1);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
