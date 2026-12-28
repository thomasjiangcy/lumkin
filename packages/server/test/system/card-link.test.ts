import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

it.live(
  "opens a card at Cloudflare when its link asks, and keeps an answered one for the app",
  () =>
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
      const [{ url }, model] = yield* Effect.all(
        [
          serve({ LUMKIN_DATA_DIR: directory }),
          startEmulator([
            {
              id: "ask",
              match: { textContains: "Listen to audio.", hasToolResult: false },
              reply: [
                {
                  type: "tool_call",
                  name: "settings__connect",
                  arguments: { service: "transcription", message: "Connect transcription?" },
                },
              ],
            },
            { id: "wait", match: {}, reply: [{ type: "text", text: "Ready when you are." }] },
          ]),
        ],
        { concurrency: "unbounded" },
      );
      const page = yield* signedUpPage(directory, url, model.url);

      yield* Effect.promise(async () => {
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Listen to audio.");
        await page.getByRole("button", { name: "Send" }).click();
        await page.getByRole("button", { name: "Let Lumkin transcribe audio" }).waitFor();
        const { id, toolCallId } = await page.evaluate<{ id: string; toolCallId: string }>(
          "fetch('/threads/main/events').then((read) => read.json()).then(({ asks }) => asks[0])",
        );
        await page.goto(`${url}/asks/${id}#cloudflare`);
        await page.getByLabel("Account ID").waitFor();

        await page.goto("about:blank");
        await page.goto(`${url}/asks/${id}#app`);
        const card = page.locator(".in-app").getByRole("button", { name: "Not now" });
        await card.waitFor();
        const [answered] = await Promise.all([
          page.waitForResponse((response) => response.url().endsWith(`/open-asks/${id}`)),
          page.evaluate(
            (path) => fetch(path, { method: "POST" }).then(({ status }) => status),
            `/threads/main/asks/${toolCallId}/decline`,
          ),
        ]);
        expect(await answered.text()).toBe("");
        await page.evaluate(
          "new Promise((drawn) => requestAnimationFrame(() => setTimeout(drawn)))",
        );
        expect(await card.isVisible()).toBe(true);
        expect(await page.getByText("You can close this page").count()).toBe(0);
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
