import { hostname } from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { calls, setRules, startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { run, runUntil, serve } from "./lumkin.ts";

it.live(
  "adds a machine from the card, whose code the model never sees",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const home = yield* fs.makeTempDirectoryScoped();
      const emulator = yield* startEmulator([
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [{ type: "tool_call", name: "add_machine", arguments: {} }],
        },
        { id: "wait", match: {}, reply: [{ type: "text", text: "Go ahead." }] },
      ]);
      const [{ url }, page] = yield* Effect.all([serve({ LUMKIN_DATA_DIR: directory }), newPage], {
        concurrency: "unbounded",
      });
      const link = (yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })).stdout;

      const copied = yield* Effect.promise(async () => {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.goto(link.trim());
        await page.getByRole("button", { name: "Create a passkey" }).click();
        await page.getByText("Which provider should Lumkin use?").waitFor();
        await page.evaluate(
          (url) =>
            fetch("/connections/openai", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ url }),
            }),
          `${emulator.url}/v1`,
        );
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Add my server.");
        await page.getByRole("button", { name: "Send" }).click();
        await page.getByText("Go ahead.", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Add a machine" }).click();
        await page.getByRole("button", { name: "Copy the command" }).click();
        await page.getByRole("button", { name: "Copied" }).waitFor();

        return page.evaluate<string>("navigator.clipboard.readText()");
      });
      const [, code = ""] =
        /^curl -fsSL \S+\/join \| sh -s (\w{4}-\w{4}-\w{4})$/.exec(copied) ?? [];
      expect(copied).toBe(`curl -fsSL ${url}/join | sh -s ${code}`);

      yield* setRules(emulator.url, [
        { id: "joined", match: {}, reply: [{ type: "text", text: "It's here." }] },
      ]);
      const joining = yield* runUntil(["node", "join", url, code], { HOME: home });
      yield* joining.says(`Joined ${url} as `);

      yield* Effect.promise(async () => {
        await page.getByText(`Added ${hostname().replace(/\.local$/, "")}`).waitFor();
        await page.getByText("It's here.", { exact: true }).waitFor();
        expect(await page.getByRole("button", { name: "Add a machine" }).count()).toBe(0);
      });

      const seen = JSON.stringify(yield* calls(emulator.url));
      expect(seen).toContain("The owner added ");
      expect(seen).not.toContain(code);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
