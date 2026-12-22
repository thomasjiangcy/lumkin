import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { calls, setRules, startEmulator } from "../integration/emulator.ts";
import { newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

it.live(
  "invites someone from a card, who gets a Lumkin of their own on the page",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const emulator = yield* startEmulator([
        {
          id: "ask",
          match: { hasToolResult: false },
          reply: [{ type: "tool_call", name: "invite_person", arguments: { name: "Ana" } }],
        },
        { id: "wait", match: {}, reply: [{ type: "text", text: "Send her the link." }] },
      ]);
      const [{ url }, mine, hers] = yield* Effect.all(
        [serve({ LUMKIN_DATA_DIR: directory }), newPage, newPage],
        { concurrency: "unbounded" },
      );
      const setup = (yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })).stdout;

      const link = yield* Effect.promise(async () => {
        await mine.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await mine.goto(setup.trim());
        await mine.getByRole("button", { name: "Create a passkey" }).click();
        await mine.getByText("Which provider should Lumkin use?").waitFor();
        await mine.evaluate(
          (url) =>
            fetch("/connections/openai", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ url }),
            }),
          `${emulator.url}/v1`,
        );
        await mine.getByRole("textbox", { name: "Write to Lumkin" }).fill("Invite Ana.");
        await mine.getByRole("button", { name: "Send" }).click();
        await mine.getByText("Send her the link.", { exact: true }).waitFor();
        await mine.getByRole("button", { name: "Invite Ana" }).click();
        await mine.getByRole("button", { name: "Copy the link" }).click();
        await mine.getByRole("button", { name: "Copied" }).waitFor();

        return mine.evaluate<string>("navigator.clipboard.readText()");
      });
      expect(link).toMatch(new RegExp(`^${url}/invite#[\\w-]{43}$`));

      yield* setRules(emulator.url, [
        { id: "joined", match: {}, reply: [{ type: "text", text: "She's in." }] },
      ]);
      yield* Effect.promise(async () => {
        await hers.goto(link);
        await hers.getByRole("heading", { name: "You're invited to Lumkin" }).waitFor();
        expect(hers.url()).toBe(`${url}/invite`);
        await hers.getByRole("button", { name: "Create a passkey" }).click();
        await hers.getByText("Which provider should Lumkin use?").waitFor();
        expect(await hers.getByText("Invite Ana.").count()).toBe(0);

        await mine.getByText("Ana joined", { exact: true }).waitFor();
        await mine.getByText("She's in.", { exact: true }).waitFor();
        expect(await mine.getByRole("button", { name: "Invite Ana" }).count()).toBe(0);
      });

      expect(JSON.stringify(yield* calls(emulator.url))).not.toContain(link.split("#")[1]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
