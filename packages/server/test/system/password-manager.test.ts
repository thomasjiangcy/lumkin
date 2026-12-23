import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";

import { newPage } from "./browser.ts";
import { run, serve } from "./lumkin.ts";

const answeredByExtension = (dressedUp: boolean) => `
  for (const name of ["create", "get"]) {
    const ask = navigator.credentials[name].bind(navigator.credentials);
    const dress = (object, kind) =>
      ${dressedUp} ? Object.setPrototypeOf(object, kind.prototype) : object;

    navigator.credentials[name] = async (options) => {
      const { id, rawId, type, response } = await ask(options);
      const { clientDataJSON, attestationObject, authenticatorData, signature, userHandle } = response;

      return dress(
        {
          id,
          rawId,
          type,
          response:
            name === "create"
              ? dress(
                  { clientDataJSON, attestationObject, getTransports: () => ["internal"] },
                  AuthenticatorAttestationResponse,
                )
              : dress(
                  { clientDataJSON, authenticatorData, signature, userHandle },
                  AuthenticatorAssertionResponse,
                ),
          getClientExtensionResults: () => ({}),
        },
        PublicKeyCredential,
      );
    };
  }
`;

for (const { reply, dressedUp } of [
  { reply: "a plain object", dressedUp: false },
  { reply: "an object the browser won't turn into JSON", dressedUp: true },
]) {
  it.live(`makes a passkey and signs in when a password manager answers with ${reply}`, () =>
    Effect.gen(function* () {
      const directory = yield* FileSystem.FileSystem.use((fs) => fs.makeTempDirectoryScoped());
      const [{ url }, page] = yield* Effect.all([serve({ LUMKIN_DATA_DIR: directory }), newPage], {
        concurrency: "unbounded",
      });
      const setup = yield* run(["init"], { LUMKIN_DATA_DIR: directory, LUMKIN_URL: url });

      yield* Effect.promise(async () => {
        await page.addInitScript(answeredByExtension(dressedUp));
        await page.goto(setup.stdout.trim());
        await page.getByRole("button", { name: "Create a passkey" }).click();
        await page.getByText("Which provider should Lumkin use?").waitFor();

        await page.context().clearCookies();
        await page.goto(`${url}/sign-in`);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.getByText("Which provider should Lumkin use?").waitFor();
        expect(new URL(page.url()).pathname).toBe("/");
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}
