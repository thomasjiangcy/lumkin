import { createHash, randomBytes } from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Schema } from "effect";

import { newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

const Connected = Schema.Struct({ session: Schema.String });

it.live("connects the app from a signed-out browser, before any model is", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const { url } = yield* serve({ LUMKIN_DATA_DIR: directory });
    const [page, init] = yield* Effect.all(
      [newPage, run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })],
      { concurrency: "unbounded" },
    );
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(32).toString("base64url");

    const back = yield* Effect.promise(async () => {
      await page.goto(init.stdout.trim());
      await page.getByRole("button", { name: "Create a passkey" }).click();
      await page.getByText("Which provider should Lumkin use?").waitFor();
      await page.context().clearCookies();

      const devtools = await page.context().newCDPSession(page);
      await devtools.send("Page.enable");
      const opened = new Promise<string>((resolve) =>
        devtools.on("Page.frameRequestedNavigation", (asked) => resolve(asked.url)),
      );

      await page.goto(`${url}/connect-app?challenge=${challenge}&state=${state}`);
      await page.getByRole("heading", { name: "Connect the app on this Mac?" }).waitFor();
      await page.getByRole("button", { name: "Use passkey" }).click();
      await page.getByText("Done. You can go back to the app.", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Open Lumkin" }).waitFor();

      return new URL(await opened);
    });
    expect(`${back.protocol}//${back.host}`).toBe("lumkin://connected");
    expect(back.searchParams.get("state")).toBe(state);

    const answer = yield* Effect.promise(() =>
      fetch(`${url}/sign-in/app`, {
        method: "POST",
        headers: { origin: url, "content-type": "application/json" },
        body: JSON.stringify({ code: back.searchParams.get("code"), verifier }),
      }).then((response) => response.json()),
    );
    const { session } = yield* Schema.decodeUnknownEffect(Connected)(answer);
    const connections = yield* Effect.promise(() =>
      fetch(`${url}/connections`, { headers: { cookie: `__Host-lumkin_session=${session}` } }),
    );
    expect(connections.status).toBe(200);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
