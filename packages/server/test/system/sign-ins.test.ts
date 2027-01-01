import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { setRules, startEmulator } from "../integration/emulator.ts";
import { addingDevice, showDeviceCode, signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

it.live("asks about the app, then signs it and this browser out from a card opened by asking", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(addingDevice)],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    const app = yield* Effect.promise(async () => {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await showDeviceCode(page);
      await page.getByRole("button", { name: "Copy link" }).click();
      await page.getByRole("button", { name: "Copied" }).waitFor();

      return page.evaluate<string>("navigator.clipboard.readText()");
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

    yield* Effect.promise(async () => {
      const connected = await fetch(`${url}/sign-in/ios`, {
        method: "POST",
        headers: {
          origin: url,
          "content-type": "application/json",
          "user-agent": "Lumkin (iPhone)",
        },
        body: JSON.stringify({ code: new URL(app).hash.slice(1) }),
      });
      const { session } = JSON.parse(await connected.text());
      const statusOnPhone = () =>
        fetch(`${url}/connections`, {
          headers: { cookie: `__Host-lumkin_session=${session}` },
        }).then(({ status }) => status);
      expect(await statusOnPhone()).toBe(200);

      await page.getByText("All set.", { exact: true }).waitFor();
      const newSignIn = page.getByRole("button", { name: "New sign-in: Lumkin app on iPhone" });
      await newSignIn.click();
      await page.getByRole("button", { name: "Yes, it was me" }).click();
      await newSignIn.waitFor({ state: "detached" });
      expect(await statusOnPhone()).toBe(200);

      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Where am I signed in?");
      await page.getByRole("button", { name: "Send" }).click();
      await page.getByRole("button", { name: "Where you're signed in" }).click();
      await page.getByRole("button", { name: "Sign out Lumkin app on iPhone" }).click();
      await page.getByRole("status").getByText("Signed out", { exact: true }).waitFor();
      expect(await statusOnPhone()).toBe(401);

      await page.getByRole("button", { name: /^Sign out / }).click();
      await page.waitForURL(({ pathname }) => pathname === "/sign-in");
      await page.goto(url);
      expect(new URL(page.url()).pathname).toBe("/sign-in");
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
