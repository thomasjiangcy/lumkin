import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { startEmulator } from "../integration/emulator.ts";
import { signedUpPage } from "./browser.ts";
import { serve } from "./lumkin.ts";

const asking = [
  {
    id: "ask",
    match: { hasToolResult: false },
    reply: [
      {
        type: "tool_call",
        name: "settings__invite_person",
        arguments: { name: "Ana", message: "Here you go." },
      },
      { type: "tool_call", name: "machines__add", arguments: { message: "Here you go." } },
      {
        type: "tool_call",
        name: "settings__connect",
        arguments: { service: "google", message: "Connect google?" },
      },
      { type: "tool_call", name: "settings__add_sign_in", arguments: { message: "Here you go." } },
    ],
  },
  { id: "wait", match: {}, reply: [{ type: "text", text: "Go ahead." }] },
];

it.live("keeps a card as it is when the browser won't copy, with its text there to select", () =>
  Effect.gen(function* () {
    const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
    const [{ url }, model] = yield* Effect.all(
      [serve({ LUMKIN_DATA_DIR: directory }), startEmulator(asking)],
      { concurrency: "unbounded" },
    );
    const page = yield* signedUpPage(directory, url, model.url);

    yield* Effect.promise(async () => {
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const refused = page.getByRole("alert");
      const selecting = async (text: string) => {
        await page.getByText(text).click();

        return page.evaluate<string>("getSelection().toString()");
      };
      const openNext = async (next: string) => {
        await button(next).click();
        await refused.waitFor({ state: "detached" });
      };
      await page.context().grantPermissions([]);
      await page.getByRole("textbox", { name: "Write to Lumkin" }).fill("Set it all up.");
      await button("Send").click();
      await page.getByText("Go ahead.", { exact: true }).waitFor();

      await button("Invite Ana").click();
      await button("Copy the link").click();
      await refused.waitFor();
      expect(await refused.innerText()).toBe("Couldn't copy. Select it and copy it yourself.");
      expect(await selecting(`${url}/invite#`)).toMatch(new RegExp(`^${url}/invite#[\\w-]{43}$`));

      await openNext("Add a machine");
      await button("Copy the command").click();
      await refused.waitFor();
      expect(await selecting(`curl -fsSL ${url}/join`)).toMatch(/\| sh -s [\w-]+$/);

      await openNext("Sign in on another device");
      await button("Use passkey").click();
      await button("Copy link").click();
      await refused.waitFor();
      expect(await refused.innerText()).toBe("Couldn't copy. Scan the code instead.");
      expect(await page.getByRole("img", { name: "The code for the other device" }).count()).toBe(
        1,
      );

      await button("Connect Google").click();
      await page.getByRole("textbox", { name: "Client ID" }).fill("made-up");
      await button("Copy the return address").click();
      await page.getByRole("dialog").getByRole("alert").waitFor();
      expect(await page.getByRole("textbox", { name: "Client ID" }).inputValue()).toBe("made-up");
      expect(await selecting(`${url}/connections/google/finish`)).toBe(
        `${url}/connections/google/finish`,
      );
    });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
