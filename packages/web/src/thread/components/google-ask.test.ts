import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { CopyText } from "./copying.ts";
import { GoogleAskMessage, GoogleAskNoDeps, ReadGoogleStatus } from "./google-ask.ts";

const button = (name: string) => HtmlLocator.role("button", { name });

it.live("copies each address Google asks for, whatever page Lumkin's return address is", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(GoogleAskNoDeps, {
      id: "ask-google",
      thread: "main",
      toolCallId: "call",
      account: null,
      returnAddress: "https://lumkin.example/connections/google/finish",
    });

    scene
      .resolve(
        ReadGoogleStatus,
        GoogleAskMessage.SucceededReadGoogleStatus({
          clientSaved: false,
          canSetUp: true,
          accounts: [],
        }),
      )
      .click(button("Copy the home page's address"))
      .expectExact(CopyText.make({ text: "https://lumkin.example/about" }))
      .resolve(CopyText, "copied")
      .click(button("Copy the privacy policy's address"))
      .expectExact(CopyText.make({ text: "https://lumkin.example/privacy" }))
      .resolve(CopyText, "refused")
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Couldn't copy. Select it and copy it yourself.")
      .expect(button("Copied"))
      .toHaveCount(1);
  }),
);
