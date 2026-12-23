import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import type { LocalTranscriptionStatus } from "@lumkin/api/connections/local-transcription.ts";
import { uuid } from "#workbench/uuid.ts";
import {
  CancelDownload,
  ChooseLocal,
  ConnectCloudflare,
  DeclineTranscription,
  ReadLocal,
  TranscriptionAskMessage,
  TranscriptionAskNoDeps,
  WaitForDownload,
} from "./transcription-ask.ts";

const props = {
  id: "ask-call-audio",
  thread: uuid(3),
  toolCallId: "call-audio",
  start: "local",
} as const;
const accountId = HtmlLocator.placeholder("Account ID");
const token = HtmlLocator.placeholder("API token");
const connect = HtmlLocator.role("button", { name: "Connect" });
const alert = HtmlLocator.role("alert");
const button = (name: string) => HtmlLocator.role("button", { name });
const read = (status: typeof LocalTranscriptionStatus.Type) =>
  TranscriptionAskMessage.SucceededReadLocal({ status });
const partway = { _tag: "Downloading", received: 138_000_000, total: 335_969_280 } as const;

const offered = Effect.map(HtmlScene.make(TranscriptionAskNoDeps, props), (scene) =>
  scene.resolve(ReadLocal, read({ _tag: "Absent" })),
);

it.live("downloads what transcribes on the server, shows how far it is, and uses it", () =>
  Effect.gen(function* () {
    const scene = yield* offered;

    scene
      .expect(Locator.text("Recommended"))
      .toHaveCount(1)
      .click(button("Download"))
      .expectExact(ChooseLocal.make({}))
      .expect(Locator.text("Downloading…"))
      .toHaveCount(1)
      .resolve(ChooseLocal, TranscriptionAskMessage.SucceededChooseLocal({ status: partway }))
      .expect(Locator.text("Downloading · 138 of 336 MB"))
      .toHaveCount(1)
      .resolve(WaitForDownload, TranscriptionAskMessage.WaitedForDownload())
      .resolve(ReadLocal, TranscriptionAskMessage.FailedReadLocal())
      .expect(Locator.text("Downloading · 138 of 336 MB"))
      .toHaveCount(1)
      .resolve(WaitForDownload, TranscriptionAskMessage.WaitedForDownload())
      .resolve(ReadLocal, read({ _tag: "Ready" }))
      .expect(Locator.text("Ready"))
      .toHaveCount(1);
  }),
);

it.live("stops the download when it's cancelled, and shows one that stopped by itself", () =>
  Effect.gen(function* () {
    const scene = yield* offered;

    scene
      .click(button("Download"))
      .resolve(ChooseLocal, TranscriptionAskMessage.SucceededChooseLocal({ status: partway }))
      .keepPending(WaitForDownload)
      .click(button("Cancel"))
      .resolve(CancelDownload, TranscriptionAskMessage.SucceededCancelDownload())
      .resolve(WaitForDownload, TranscriptionAskMessage.WaitedForDownload())
      .expect(button("Download"))
      .toHaveCount(1)
      .click(button("Download"))
      .resolve(ChooseLocal, TranscriptionAskMessage.SucceededChooseLocal({ status: partway }))
      .resolve(WaitForDownload, TranscriptionAskMessage.WaitedForDownload())
      .resolve(ReadLocal, read({ _tag: "DownloadFailed" }))
      .expect(Locator.text("The download stopped"))
      .toHaveCount(1)
      .click(button("Try again"))
      .resolve(
        ChooseLocal,
        TranscriptionAskMessage.SucceededChooseLocal({ status: { _tag: "Ready" } }),
      );
  }),
);

it.live("stops the download when Cloudflare is chosen instead, and can go back", () =>
  Effect.gen(function* () {
    const scene = yield* offered;

    scene
      .click(button("Download"))
      .resolve(ChooseLocal, TranscriptionAskMessage.SucceededChooseLocal({ status: partway }))
      .keepPending(WaitForDownload)
      .click(button("Or use Cloudflare for more languages"))
      .resolve(CancelDownload, TranscriptionAskMessage.SucceededCancelDownload())
      .resolve(WaitForDownload, TranscriptionAskMessage.WaitedForDownload())
      .expect(accountId)
      .toHaveCount(1)
      .click(button("Back"))
      .expect(button("Download"))
      .toHaveCount(1);
  }),
);

it.live("goes straight to Cloudflare when that's what was chosen on Telegram", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionAskNoDeps, { ...props, start: "cloudflare" });

    scene.expect(accountId).toHaveCount(1).expect(button("Download")).toBeAbsent();
  }),
);

it.live("uses what's on the server already, without downloading it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionAskNoDeps, props);

    scene
      .resolve(ReadLocal, read({ _tag: "Ready" }))
      .click(button("Use it"))
      .expect(button("Starting…"))
      .toBeDisabled()
      .resolve(
        ChooseLocal,
        TranscriptionAskMessage.SucceededChooseLocal({ status: { _tag: "Ready" } }),
      )
      .expect(Locator.text("Ready"))
      .toHaveCount(1);
  }),
);

it.live("asks for a Cloudflare account and token when the server is too small", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(TranscriptionAskNoDeps, props);

    scene
      .resolve(ReadLocal, read({ _tag: "DoesNotFit" }))
      .expect(button("Back"))
      .toBeAbsent()
      .expect(Locator.text("Let Lumkin transcribe audio"))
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
    const scene = yield* offered;

    scene
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineTranscription.make({ thread: props.thread, toolCallId: "call-audio" }))
      .resolve(DeclineTranscription, TranscriptionAskMessage.FailedDeclineTranscription())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);
