import { createServer } from "node:http";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, FileSystem } from "effect";
import type { Page } from "playwright-core";

import { startEmulator } from "../server/test/integration/emulator.ts";
import { connectingIPhone, showIPhoneCode, signedUpPage } from "../server/test/system/browser.ts";
import { freePort, serve } from "../server/test/system/lumkin.ts";
import { CommandFailed, simulatorNamed, xcrun } from "./simulator.ts";

const cardOn = Effect.fnUntraced(function* (page: Page) {
  const port = yield* freePort;

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer((request, response) => {
        if (request.url !== "/card") {
          response.writeHead(302, { location: "/card" }).end();
          return;
        }
        void showIPhoneCode(page)
          .then(() => page.locator(".qr").screenshot())
          .then(
            (picture) => response.end(picture),
            (error: unknown) => response.writeHead(500).end(String(error)),
          );
      }).listen(port, "127.0.0.1"),
    ),
    (server) => Effect.sync(() => server.close()),
  );

  return `http://localhost:${port}`;
});

const lint = xcrun([
  "swift-format",
  "lint",
  "--strict",
  "--recursive",
  "Lumkin",
  "LumkinTests",
  "Workbench",
]);

const test = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();
  const [device, { url }, model] = yield* Effect.all(
    [
      simulatorNamed("Lumkin tests"),
      serve({ LUMKIN_DATA_DIR: directory }),
      startEmulator(connectingIPhone),
    ],
    { concurrency: "unbounded" },
  );
  const card = yield* cardOn(yield* signedUpPage(directory, url, model.url));
  const output = yield* xcrun(
    [
      "xcodebuild",
      "test",
      "-project",
      "Lumkin.xcodeproj",
      "-scheme",
      "Lumkin",
      "-destination",
      `platform=iOS Simulator,id=${device}`,
    ],
    { TEST_RUNNER_CARD_URL: `${card}/card`, TEST_RUNNER_REDIRECTING_URL: card },
  );

  const ran = /Test run with [1-9]\d* tests.* passed.*/.exec(output);

  if (ran === null) {
    return yield* new CommandFailed({ message: `${output}\nNo tests ran` });
  }
  yield* Effect.sync(() => process.stdout.write(`${ran[0]}\n`));
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

NodeRuntime.runMain(Effect.andThen(lint, test));
