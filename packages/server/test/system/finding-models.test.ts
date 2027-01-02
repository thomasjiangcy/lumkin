import { createServer } from "node:http";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { connectOpenAi, signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const showing = [
  {
    id: "show",
    match: { hasToolResult: false },
    reply: [
      { type: "tool_call", name: "settings__show_models", arguments: { message: "Here you go." } },
    ],
  },
  { id: "wait", match: {}, reply: [{ type: "text", text: "Take your pick." }] },
];

const providerWithManyModels = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{ readonly url: string; readonly close: () => void }>((resolve) => {
        const data = Array.from({ length: 60 }, (_, n) => ({ id: `model-${n}`, created: n }));
        const server = createServer((_, response) => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ data }));
        });

        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = typeof address === "object" && address !== null ? address.port : 0;

          resolve({ url: `http://127.0.0.1:${port}/v1`, close: () => server.close() });
        });
      }),
  ),
  ({ close }) => Effect.sync(close),
);

it.live("keeps the search field in reach in a long list, and starts at the first found", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model, provider] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(showing), providerWithManyModels],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    yield* Effect.promise(async () => {
      const button = (name: string | RegExp) => page.getByRole("button", { name });
      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Show my models.");
      await button("Send").click();
      await page.getByText("Take your pick.", { exact: true }).waitFor();
      await connectOpenAi(page, provider.url);

      await button("Your models").click();
      await button(/^Main model/).click();
      await button(/^Show all /).click();
      const search = page.getByRole("textbox", { name: "Find a model" });
      const option = (name: string) => page.getByRole("radio", { name, exact: true });
      const top = async (name: string) => (await option(name).boundingBox())?.y ?? Number.NaN;
      await option("model-0").scrollIntoViewIfNeeded();
      expect(await top("model-59")).toBeLessThan(0);

      const field = await search.boundingBox();
      expect(field?.y).toBeGreaterThan(0);

      await search.click();
      await page.keyboard.type("model");
      await expect
        .poll(() => top("model-59"))
        .toBeGreaterThan((field?.y ?? Number.NaN) + (field?.height ?? Number.NaN));
      expect(await top("model-59")).toBeLessThan(page.viewportSize()?.height ?? Number.NaN);
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
