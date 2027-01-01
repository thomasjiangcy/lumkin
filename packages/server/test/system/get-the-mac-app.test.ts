import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { newPageOn } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

it.live("offers the Mac app only on its own page, and goes on in the browser", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const [page, init] = yield* Effect.all(
      [
        newPageOn("Macintosh; Intel Mac OS X 10_15_7"),
        run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url }),
      ],
      { concurrency: "unbounded" },
    );

    yield* Effect.promise(async () => {
      await page.goto(init.stdout.trim());
      await page.getByRole("button", { name: "Create a passkey" }).click();
      await page.getByText("Which provider should Lumkin use?").waitFor();
      await page.goto(`${url}/mac`);
      await page.getByRole("heading", { name: "Get Lumkin for Mac" }).waitFor();
      await page.route("https://github.com/**", (route) =>
        route.fulfill({
          body: "Lumkin",
          headers: { "content-disposition": "attachment; filename=Lumkin.dmg" },
        }),
      );
      const downloading = page.waitForEvent("download");
      await page.getByText("Download", { exact: true }).click();
      expect((await downloading).suggestedFilename()).toBe("Lumkin.dmg");
      await page.getByText("Open Lumkin", { exact: true }).waitFor();
      await page.reload();
      await page.getByRole("button", { name: "Continue in browser" }).click();
      await page.getByText("Which provider should Lumkin use?").waitFor();
    });
    expect(page.url()).toBe(`${url}/`);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
