import { hostname } from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { Control } from "#control/control.ts";
import { calls, setRules, startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { homeWithoutSandboxes, inControl, run, runUntil, serve } from "./lumkin.ts";

it.live(
  "adds a machine from a card, whose code the model never sees, and removes it from another",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const home = yield* homeWithoutSandboxes;
      const emulator = yield* startEmulator([
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [
            { type: "tool_call", name: "machines__add", arguments: { message: "Here you go." } },
          ],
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
      expect(yield* joining.ended).toBe(0);
      const node = yield* runUntil(["node"], { HOME: home });
      yield* node.says(`Connected to ${url} as `);

      yield* Effect.promise(async () => {
        await page.getByText(`Added ${hostname().replace(/\.local$/, "")}`).waitFor();
        await page.getByText("It's here.", { exact: true }).waitFor();
        expect(await page.getByRole("button", { name: "Add a machine" }).count()).toBe(0);
      });

      const seen = JSON.stringify(yield* calls(emulator.url));
      expect(seen).toContain("The owner added ");
      expect(seen).not.toContain(code);

      const machine = yield* inControl(
        directory,
        Effect.flatMap(Control, (control) => control`select id from machines`),
      );
      yield* setRules(emulator.url, [
        {
          id: "remove",
          match: {},
          times: 1,
          reply: [{ type: "tool_call", name: "machines__remove", arguments: machine[0] ?? {} }],
        },
        { id: "check", match: {}, reply: [{ type: "text", text: "Are you sure?" }] },
      ]);
      yield* Effect.promise(async () => {
        await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Remove it.");
        await page.getByRole("button", { name: "Send" }).click();
        await page.getByText("Are you sure?", { exact: true }).waitFor();
        await page.getByRole("button", { name: /^Remove .+\?$/ }).click();
      });
      yield* setRules(emulator.url, [
        { id: "gone", match: {}, reply: [{ type: "text", text: "It's gone." }] },
      ]);
      yield* Effect.promise(async () => {
        await page.getByRole("button", { name: "Remove", exact: true }).click();
        await page.getByText("It's gone.", { exact: true }).waitFor();
      });
      yield* node.says("This machine was removed from Lumkin, so its key was deleted");
      expect(yield* node.ended).toBe(0);

      const again = yield* run(["node"], { HOME: home });
      expect(again.stderr).toContain("hasn't joined a Lumkin yet");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
