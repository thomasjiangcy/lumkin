import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { DeclineAsk, Lapses } from "./ask.ts";
import {
  PairWhatsApp,
  ReadWhatsAppStatus,
  WhatsAppAskEvents,
  WhatsAppAskMessage,
  WhatsAppAskNoDeps,
} from "./whatsapp-ask.ts";

const props = {
  id: "ask-call-whatsapp",
  thread: uuid(3),
  toolCallId: "call-whatsapp",
  reconnecting: false,
};
const number = "+15550000001";
const url = "https://wa.me/15550000001?text=Lumkin%20Zx8mQ2";
const expiresAt = 1_800_000_000_000;

const opened = (now: string | null = null, paired = false, reconnecting = false) =>
  Effect.map(HtmlScene.make(WhatsAppAskNoDeps, { ...props, reconnecting }), (scene) =>
    scene
      .expectExact(ReadWhatsAppStatus.make({}))
      .resolve(
        ReadWhatsAppStatus,
        WhatsAppAskMessage.SucceededReadWhatsAppStatus({ number: now, paired }),
      ),
  );

const linked = (step: Parameters<typeof WhatsAppAskMessage.Linked>[0]["step"]) =>
  WhatsAppAskMessage.Linked({ step });

const button = (name: string) => HtmlLocator.role("button", { name });
const code = HtmlLocator.role("img", { name: "The code to link WhatsApp" });
const alert = HtmlLocator.role("alert");
const open = HtmlLocator.role("link", { name: "Open WhatsApp" });

it.live("points to what WhatsApp says first, then links a number and pairs the owner", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    expect(scene.subscriptions).toEqual([]);
    scene
      .expect(HtmlLocator.role("link", { name: "what WhatsApp says about unofficial apps" }))
      .toHaveAttribute("href", "https://faq.whatsapp.com/1217634902127718")
      .click(button("Continue"))
      .expect(code)
      .toBeAbsent();

    const [linking] = scene.subscriptions;
    scene
      .subscription(linking!, linked({ type: "starting" }))
      .subscription(linking!, linked({ type: "code", qr: "first" }))
      .expect(code)
      .toExist()
      .subscription(linking!, linked({ type: "linked", number, paired: false }))
      .expectExact(PairWhatsApp.make({}))
      .resolve(PairWhatsApp, WhatsAppAskMessage.SucceededPairWhatsApp({ url, expiresAt }))
      .expectMount(Lapses({ expiresAt }))
      .expect(open)
      .toHaveAttribute("href", url);
    expect(scene.subscriptions).toEqual([]);
  }),
);

it.live("is connected at once when the same number is linked again", () =>
  Effect.gen(function* () {
    const scene = yield* opened(null, true, true);

    scene.click(button("Continue"));
    scene
      .subscription(scene.subscriptions[0]!, linked({ type: "linked", number, paired: true }))
      .expect(Locator.text("Connected"))
      .toHaveCount(1);
  }),
);

it.live("says why linking stopped, and starts over when asked", () =>
  Effect.gen(function* () {
    const scene = yield* opened();

    scene.click(button("Continue"));
    const [first] = scene.subscriptions;
    scene
      .subscription(first!, linked({ type: "code", qr: "first" }))
      .subscription(first!, linked({ type: "failed", why: "expired" }))
      .expect(code)
      .toBeAbsent()
      .expect(alert)
      .toHaveText("That code ran out before it was scanned.");
    expect(scene.subscriptions).toEqual([]);

    scene.click(button("Try again")).expect(alert).toBeAbsent();
    expect(scene.subscriptions).toHaveLength(1);
    expect(scene.subscriptions).not.toContain(first);
  }),
);

it.live("only pairs when there's a number already, and gets a new link when one runs out", () =>
  Effect.gen(function* () {
    const scene = yield* opened(number);
    const pairs = WhatsAppAskMessage.SucceededPairWhatsApp({ url, expiresAt });

    scene
      .expectExact(PairWhatsApp.make({}))
      .resolve(PairWhatsApp, pairs)
      .expectMount(Lapses({ expiresAt }))
      .click(open)
      .mounted(Lapses)
      .expect(alert)
      .toHaveText("That link expired before Lumkin heard from you. Open the new one.")
      .expectExact(PairWhatsApp.make({}))
      .resolve(PairWhatsApp, WhatsAppAskMessage.FailedPairWhatsApp())
      .click(button("Try again"))
      .expectExact(PairWhatsApp.make({}))
      .resolve(PairWhatsApp, pairs)
      .expectMount(Lapses({ expiresAt }));
  }),
);

it.live("says which number a new one would replace, and can be left alone", () =>
  Effect.gen(function* () {
    const scene = yield* opened(number, true);

    scene
      .expect(Locator.text(`You talk to Lumkin on ${number} now.`, { exact: false }))
      .toHaveCount(1)
      .click(button("Not now"))
      .expectExact(DeclineAsk.make({ thread: props.thread, toolCallId: props.toolCallId }))
      .resolve(DeclineAsk, false)
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);

it.live("can be left when it was opened to reconnect", () =>
  Effect.gen(function* () {
    const scene = yield* opened(null, true, true);

    scene.click(button("Cancel")).emitted(WhatsAppAskEvents.Cancelled());
  }),
);
