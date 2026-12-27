import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const switching = (id: string, says: string, value: string) => [
  {
    id,
    match: { textContains: says, hasToolResult: false },
    reply: [
      { type: "tool_call", name: "settings__update", arguments: { key: "locale.language", value } },
    ],
  },
];

it.live("shows the page in the language they ask for, once nothing on it is unsent", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();
    const [{ url }, model] = yield* Effect.all(
      [
        serve({ LUMKIN_DATA_DIR: directory }),
        startEmulator([
          ...switching("chinese", "Switch to Chinese.", "zh-Hans"),
          ...switching("english", "Switch to English.", "en"),
          { id: "done", match: {}, reply: [{ type: "text", text: "Done." }] },
        ]),
      ],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    yield* Effect.promise(async () => {
      const english = page.getByRole("textbox", { name: "Write to Lumkin" });
      const chinese = page.getByRole("textbox", { name: "给 Lumkin 写消息" });

      await english.fill("Switch to Chinese.");
      await english.press("Enter");
      await chinese.waitFor();
      expect(await page.locator("html").getAttribute("lang")).toBe("zh-Hans");
      await page.getByText("Done.").waitFor();

      await chinese.fill("Half a thought");
      const asked = await page.evaluate(() =>
        fetch("/threads/main/messages", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": "elsewhere" },
          body: JSON.stringify({ content: [{ type: "text", text: "Switch to English." }] }),
        }).then(({ status }) => status),
      );
      expect(asked).toBe(202);
      await page.getByText("Done.").nth(1).waitFor();
      expect(await chinese.inputValue()).toBe("Half a thought");

      await chinese.press("Enter");
      await english.waitFor();
      await page.getByText("Half a thought").waitFor();
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
