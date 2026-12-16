import { Effect } from "effect";
import { chromium } from "playwright-core";

export const newPage = Effect.gen(function* () {
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch({ channel: "chromium" })),
    (browser) => Effect.promise(() => browser.close()),
  );
  const context = yield* Effect.promise(() => browser.newContext());
  const page = yield* Effect.promise(() => context.newPage());
  const devtools = yield* Effect.promise(() => context.newCDPSession(page));

  yield* Effect.promise(() => devtools.send("WebAuthn.enable"));
  yield* Effect.promise(() =>
    devtools.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    }),
  );

  return page;
});
