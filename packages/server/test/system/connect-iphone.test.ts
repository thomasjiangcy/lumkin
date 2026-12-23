import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Schema } from "effect";

import { calls, setRules, startEmulator } from "../integration/emulator.ts";
import { connectingIPhone, showIPhoneCode, signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const Connected = Schema.Struct({ session: Schema.String });

it.live(
  "connects an iPhone from a card, whose code the model never sees",
  () =>
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
      const [{ url }, model] = yield* Effect.all(
        [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(connectingIPhone)],
        { concurrency: "unbounded" },
      );
      const page = yield* signedUpPage(directory, url, model.url);

      const link = yield* Effect.promise(async () => {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.emulateMedia({ colorScheme: "dark" });
        await showIPhoneCode(page);
        expect(
          await page.evaluate(
            "[...document.querySelectorAll('.qr-code path')].map((path) => getComputedStyle(path).fill)",
          ),
        ).toEqual(["rgb(247, 250, 251)", "rgb(47, 65, 87)"]);
        await page.getByRole("button", { name: "Copy code" }).click();
        await page.getByRole("button", { name: "Copied" }).waitFor();

        return page.evaluate<string>("navigator.clipboard.readText()");
      });
      expect(link).toMatch(new RegExp(`^${url}/#[\\w-]{43}$`));
      const code = new URL(link).hash.slice(1);

      yield* setRules(model.url, [
        { id: "connected", match: {}, reply: [{ type: "text", text: "It's on your phone." }] },
      ]);
      const answer = yield* Effect.promise(() =>
        fetch(`${url}/sign-in/iphone`, {
          method: "POST",
          headers: { origin: url, "content-type": "application/json" },
          body: JSON.stringify({ code }),
        }).then((response) => response.json()),
      );
      const { session } = yield* Schema.decodeUnknownEffect(Connected)(answer);
      const connections = yield* Effect.promise(() =>
        fetch(`${url}/connections`, { headers: { cookie: `__Host-lumkin_session=${session}` } }),
      );
      expect(connections.status).toBe(200);

      yield* Effect.promise(async () => {
        await page.getByText("It's on your phone.", { exact: true }).waitFor();
        await page.getByText("Connected your iPhone", { exact: true }).first().waitFor();
        expect(await page.getByRole("button", { name: "Connect your iPhone" }).count()).toBe(0);
      });

      const seen = JSON.stringify(yield* calls(model.url));
      expect(seen).toContain("The owner connected their iPhone.");
      expect(seen).not.toContain(code);
      expect(seen).not.toContain(session);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  60_000,
);
