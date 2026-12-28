import { Effect } from "effect";
import { type Browser, chromium } from "playwright-core";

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

  return yield* Effect.promise(async () => {
    const context = await browser.newContext();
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
  });
});
