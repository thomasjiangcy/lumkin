import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { setRules, startEmulator } from "../integration/emulator.ts";
import { addingDevice, newPage, showDeviceCode, signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

it.live("removes the first browser's passkey from a second one, and signs the first out", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(addingDevice)],
      { concurrency: "unbounded" },
    );
    const [page, other] = yield* Effect.all([signedUpPage(directory, url, model.url), newPage], {
      concurrency: "unbounded",
    });

    yield* Effect.promise(async () => {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await showDeviceCode(page);
      await page.getByRole("button", { name: "Copy link" }).click();
      await page.getByRole("button", { name: "Copied" }).waitFor();
      await other.goto(await page.evaluate<string>("navigator.clipboard.readText()"));
      await other.getByRole("button", { name: "Create a passkey" }).click();
      await other.waitForURL(`${url}/`);
      await page.getByRole("button", { name: /^New sign-in: / }).click();
      await page.getByRole("button", { name: "Yes, it was me" }).click();
    });
    yield* setRules(model.url, [
      {
        id: "ask",
        match: { textContains: "Where am I signed in?", hasToolResult: false },
        reply: [
          {
            type: "tool_call",
            name: "settings__show_sign_ins",
            arguments: { message: "Here you go." },
          },
        ],
      },
      { id: "otherwise", match: {}, reply: [{ type: "text", text: "All set." }] },
    ]);

    const visits: Array<string> = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) {
        visits.push(request.url());
      }
    });

    yield* Effect.promise(async () => {
      await other.getByRole("textbox", { name: "Write to Lumkin" }).fill("Where am I signed in?");
      await other.getByRole("button", { name: "Send" }).click();
      await other.getByRole("button", { name: "Where you're signed in" }).click();
      await other
        .getByRole("button", { name: /^Remove / })
        .last()
        .click();
      await other.getByRole("status").getByText("Removed", { exact: true }).waitFor();
      await other.getByRole("status").getByText("Signed out", { exact: true }).waitFor();

      await page.waitForURL(`${url}/sign-in`);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByText("That passkey wasn't accepted. Try again.").waitFor();
      expect(visits).toEqual([`${url}/sign-in`]);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
