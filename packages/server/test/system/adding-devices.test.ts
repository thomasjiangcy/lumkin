import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { addingDevice, newPage, showDeviceCode, signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

it.live("signs another browser in with its own passkey, and takes it back on a no", () =>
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
      const link = await page.evaluate<string>("navigator.clipboard.readText()");

      await other.goto(link);
      await other.getByRole("heading", { name: "Add this device" }).waitFor();
      await other.getByRole("button", { name: "Create a passkey" }).click();
      await other.waitForURL(`${url}/`);
      await other.getByText("Ready when you are.", { exact: true }).first().waitFor();

      const wasItYou = page.getByRole("button", { name: /^New sign-in: / });
      await wasItYou.click();
      await page.getByRole("button", { name: "No, sign it out" }).click();
      await wasItYou.waitFor({ state: "detached" });

      await other.goto(`${url}/sign-in`);
      await other.getByRole("button", { name: "Sign in" }).click();
      await other.getByText("That passkey wasn't accepted. Try again.").waitFor();

      await other.goto("about:blank");
      await other.goto(link);
      await other.getByRole("button", { name: "Create a passkey" }).click();
      await other.getByText("This link doesn't work.").waitFor();
      expect(await other.getByRole("button", { name: "Create a passkey" }).count()).toBe(0);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("says so when the browser already has their passkey", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(addingDevice)],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    yield* Effect.promise(async () => {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await showDeviceCode(page);
      await page.getByRole("button", { name: "Copy link" }).click();
      await page.getByRole("button", { name: "Copied" }).waitFor();
      await page.goto(await page.evaluate<string>("navigator.clipboard.readText()"));
      await page.getByRole("button", { name: "Create a passkey" }).click();
      await page.getByText("This device already has your passkey.").waitFor();
      await page.getByRole("link", { name: "Sign in" }).click();
      await page.waitForURL(`${url}/sign-in`);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
