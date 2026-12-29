import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk } from "./ask.ts";
import { ConnectKernel, KernelAskMessage, KernelAskNoDeps } from "./kernel-ask.ts";

const opened = HtmlScene.make(KernelAskNoDeps, {
  id: "ask-call-browser",
  thread: uuid(3),
  toolCallId: "call-browser",
});

const keyBox = HtmlLocator.placeholder("Paste your Kernel API key");
const connect = HtmlLocator.role("button", { name: "Connect" });
const alert = HtmlLocator.role("alert");

it.live("asks for a Kernel key, and says what's wrong with one that doesn't work", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .expect(HtmlLocator.role("link", { name: "Get a key from Kernel" }))
      .toHaveAttribute("href", "https://dashboard.onkernel.com")
      .expect(connect)
      .toBeDisabled()
      .type(keyBox, "sk-wrong")
      .click(connect)
      .expectExact(ConnectKernel.make({ key: "sk-wrong" }))
      .expect(keyBox)
      .toBeDisabled()
      .resolve(ConnectKernel, KernelAskMessage.FailedConnectKernel({ failure: "refused" }))
      .expect(alert)
      .toHaveText("Kernel didn't accept that key. Copy it again from Kernel, and paste it here.")
      .type(keyBox, "sk-project")
      .expect(alert)
      .toBeAbsent()
      .click(connect)
      .expectExact(ConnectKernel.make({ key: "sk-project" }))
      .resolve(ConnectKernel, KernelAskMessage.FailedConnectKernel({ failure: "one-project" }))
      .expect(alert)
      .toHaveText("That key only covers one project. Make one for the whole organization.")
      .click(connect)
      .expectExact(ConnectKernel.make({ key: "sk-project" }))
      .resolve(ConnectKernel, KernelAskMessage.FailedConnectKernel({ failure: "unavailable" }))
      .expect(alert)
      .toHaveText("Kernel didn't answer. Try again in a moment.")
      .click(connect)
      .expectExact(ConnectKernel.make({ key: "sk-project" }))
      .resolve(ConnectKernel, KernelAskMessage.SucceededConnectKernel())
      .expect(keyBox)
      .toHaveValue("");
  }),
);

it.live("goes on without Kernel when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(HtmlLocator.role("button", { name: "Not now" }))
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-browser" }))
      .resolve(DeclineAsk, true)
      .expect(alert)
      .toBeAbsent();
  }),
);
