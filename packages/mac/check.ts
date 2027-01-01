import { createServer } from "node:http";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Console, Effect } from "effect";
import type { Page } from "playwright-core";

import { lumkinToTest, passed } from "../ios/real-lumkin.ts";
import { approveApp } from "../server/test/system/browser.ts";
import { freePort } from "../server/test/system/lumkin.ts";
import { xcodebuild } from "./build.ts";

const approve = async (page: Page, home: string, asked: string) => {
  const back = await approveApp(page, asked);
  await page.goto(home);

  return back;
};

const approvingOn = Effect.fnUntraced(function* (page: Page, home: string) {
  const port = yield* freePort;

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer((request, response) => {
        const { pathname, searchParams } = new URL(request.url ?? "", "http://localhost");

        if (pathname !== "/approve") {
          response.writeHead(401).end();
          return;
        }
        void approve(page, home, searchParams.get("page") ?? "").then(
          (back) => response.end(back),
          (error: unknown) => response.writeHead(500).end(String(error)),
        );
      }).listen(port, "127.0.0.1"),
    ),
    (server) => Effect.sync(() => server.close()),
  );

  return port;
});

const test = Effect.gen(function* () {
  const { page, url, settings } = yield* lumkinToTest;
  const port = yield* approvingOn(page, url);
  const output = yield* xcodebuild("test", "Lumkin", {
    ...settings,
    TEST_RUNNER_LUMKIN_URL: url,
    TEST_RUNNER_APPROVING_URL: `http://localhost:${port}/approve`,
    TEST_RUNNER_OLDER_URL: `localhost:${port}`,
  });

  yield* Console.log(yield* passed(output, page, "mac"));
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

NodeRuntime.runMain(test);
