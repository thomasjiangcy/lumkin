import { Effect } from "effect";
import { chromium, type Page } from "playwright-core";

import { run } from "./lumkin.ts";

const browserOn = (system: string) =>
  `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`;

export const newPageOn = Effect.fnUntraced(function* (system: string) {
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (browser) => Effect.promise(() => browser.close()),
  );
  const context = yield* Effect.promise(() => browser.newContext({ userAgent: browserOn(system) }));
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

export const newPage = newPageOn("X11; Linux x86_64");

export const connectOpenAi = (page: Page, url: string) =>
  page.evaluate(
    (url) =>
      fetch("/connections/openai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url }),
      }),
    url,
  );

export const addingDevice = [
  {
    id: "ask",
    match: { textContains: "Connect the app on my iPhone.", hasToolResult: false },
    reply: [
      { type: "tool_call", name: "settings__add_sign_in", arguments: { message: "Here you go." } },
    ],
  },
  { id: "wait", match: {}, reply: [{ type: "text", text: "Ready when you are." }] },
];

export const signedUpPage = Effect.fnUntraced(function* (
  directory: string,
  url: string,
  model: string,
) {
  const [page, init] = yield* Effect.all(
    [newPage, run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url })],
    { concurrency: "unbounded" },
  );

  yield* Effect.promise(async () => {
    await page.goto(init.stdout.trim());
    await page.getByRole("button", { name: "Create a passkey" }).click();
    await page.getByText("Which provider should Lumkin use?").waitFor();
    await connectOpenAi(page, `${model}/v1`);
  });

  return page;
});

export const showDeviceCode = async (page: Page) => {
  await page
    .getByRole("textbox", { name: "Write to Lumkin" })
    .fill("Connect the app on my iPhone.");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("button", { name: "Sign in on another device" }).click();
  await page.getByRole("button", { name: "Use passkey" }).click();
  const code = page.getByRole("img", { name: "The code for the other device" });
  await code.waitFor();

  return code;
};

export const approveApp = async (page: Page, asked: string) => {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("Page.enable");
  const opened = new Promise<string>((resolve) =>
    devtools.on("Page.frameRequestedNavigation", (asked) => resolve(asked.url)),
  );

  await page.goto(asked);
  await page.getByRole("heading", { name: "Connect the app on this Mac?" }).waitFor();
  await page.getByRole("button", { name: "Use passkey" }).click();
  await page.getByText("Open Lumkin to finish.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Open Lumkin" }).waitFor();

  return opened;
};
