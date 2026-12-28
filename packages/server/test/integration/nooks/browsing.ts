import { join } from "node:path";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { Effect, FileSystem } from "effect";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";

import { newSession } from "#login/sessions.ts";
import { type Home, inControl } from "../home.ts";

export const withBrowser = Effect.acquireRelease(
  Effect.promise(() => chromium.launch()),
  (browser) => Effect.promise(() => browser.close()),
);

export const signedInTab = Effect.fnUntraced(function* (
  browser: Browser,
  home: Home,
  personId: string,
) {
  const token = yield* inControl(home, newSession(personId));

  return yield* Effect.promise(async () => tabIn(await browser.newContext(), token));
});

const tabIn = async (context: BrowserContext, token: string) => {
  await context.addCookies([
    {
      name: "__Host-lumkin_session",
      value: token,
      domain: "localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  return context.newPage();
};

export const inWholeBrowser = Effect.fnUntraced(function* (
  home: Home,
  personId: string,
  use: (tab: Page) => Promise<void>,
) {
  const token = yield* inControl(home, newSession(personId));
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const log = join(folder, "network.json");

  yield* Effect.acquireUseRelease(
    Effect.promise(() =>
      chromium.launchPersistentContext(join(folder, "profile"), {
        channel: "chromium",
        args: [`--log-net-log=${log}`],
      }),
    ),
    (context) => Effect.promise(async () => use(await tabIn(context, token))),
    (context) => Effect.promise(() => context.close()),
  );

  return yield* fs.readFileString(log);
}, Effect.provide(NodeFileSystem.layer));
