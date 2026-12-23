import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { TranscriptionAsk, TranscriptionAskEvents } from "./transcription-ask.ts";
import {
  CheckTranscription,
  TranscriptionStoppedMessage,
  TranscriptionStoppedNoDeps,
} from "./transcription-stopped.ts";

const provider = "cloudflare_workers_ai" as const;
const button = (name: string) => HtmlLocator.role("button", { name });

it.live("asks to reconnect when the sign-in stopped working, and can be cancelled", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionStoppedNoDeps, {
      provider,
      problem: "refused",
    });
    const disconnected = Locator.text("Cloudflare is disconnected");

    scene
      .expect(disconnected)
      .toHaveCount(1)
      .click(button("Reconnect"))
      .expect(disconnected)
      .toBeAbsent()
      .childEmit(TranscriptionAsk, "transcription-reconnect", TranscriptionAskEvents.Cancelled())
      .expect(disconnected)
      .toHaveCount(1);
  }),
);

it.live("sends the operator to the service for an account problem, and checks again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionStoppedNoDeps, {
      provider,
      problem: "account",
    });
    const completed = (outcome: "refused" | "failed") =>
      TranscriptionStoppedMessage.CompletedCheckTranscription({ outcome });

    scene
      .expect(Locator.text("Cloudflare needs your attention"))
      .toHaveCount(1)
      .expect(button("Reconnect"))
      .toBeAbsent()
      .expect(HtmlLocator.role("link", { name: "Open Cloudflare" }))
      .toHaveAttributes({ href: "https://dash.cloudflare.com" })
      .click(button("Check again"))
      .expect(button("Checking…"))
      .toBeDisabled()
      .resolve(CheckTranscription, completed("refused"))
      .expect(Locator.text("Cloudflare still refuses."))
      .toHaveCount(1)
      .click(button("Check again"))
      .resolve(CheckTranscription, completed("failed"))
      .expect(Locator.text("Couldn't ask Cloudflare. Try again in a moment."))
      .toHaveCount(1);
  }),
);
