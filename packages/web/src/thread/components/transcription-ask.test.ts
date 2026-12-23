import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import {
  ConnectCloudflare,
  DeclineTranscription,
  TranscriptionAskMessage,
  TranscriptionAskNoDeps,
} from "./transcription-ask.ts";

const props = { id: "ask-call-audio", thread: uuid(3), toolCallId: "call-audio" };
const accountId = HtmlLocator.placeholder("Account ID");
const token = HtmlLocator.placeholder("API token");
const connect = HtmlLocator.role("button", { name: "Connect" });
const alert = HtmlLocator.role("alert");

it.live("asks for the account and a token, and keeps them to fix when they're refused", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionAskNoDeps, props);

    scene
      .expect(Locator.text("Let Lumkin listen to audio"))
      .toHaveCount(1)
      .type(accountId, "4f1c")
      .expect(connect)
      .toBeDisabled()
      .type(token, "wrong")
      .click(connect)
      .expectExact(ConnectCloudflare.make({ accountId: "4f1c", token: "wrong" }))
      .expect(HtmlLocator.role("button", { name: "Checking…" }))
      .toBeDisabled()
      .resolve(
        ConnectCloudflare,
        TranscriptionAskMessage.FailedConnectCloudflare({ failure: "refused" }),
      )
      .expect(alert)
      .toHaveText("Cloudflare didn't accept those. Check the account ID and token, then try again.")
      .expect(token)
      .toHaveValue("wrong")
      .type(token, "right")
      .expect(alert)
      .toBeAbsent()
      .click(connect)
      .resolve(ConnectCloudflare, TranscriptionAskMessage.SucceededConnectCloudflare())
      .expect(token)
      .toHaveValue("");
  }),
);

it.live("can be left for later", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionAskNoDeps, props);

    scene
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineTranscription.make({ thread: props.thread, toolCallId: "call-audio" }))
      .resolve(DeclineTranscription, TranscriptionAskMessage.FailedDeclineTranscription())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);
