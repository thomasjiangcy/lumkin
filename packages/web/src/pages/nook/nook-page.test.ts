import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { uuid } from "#workbench/uuid.ts";
import { PlayNook } from "#components/play-nook.ts";
import { NookPageMessage, NookPageNoDeps } from "./nook-page.ts";
import { RunNook, RunNookMessage } from "./run-nook.ts";

const id = uuid(7);
const nook = { id, name: "Recipes", scene: "reading", version: 1 };
const refresh = HtmlLocator.role("button", { name: "Refresh" });
const status = HtmlLocator.role("status");
const frame = Locator.tag("iframe");
const loading = HtmlLocator.role("img", { name: "Loading" });
const playing = PlayNook({ scene: "reading" });
const found = (version: number) => NookPageMessage.FoundNook({ nook: { ...nook, version } });

it.live("keeps the version that's open until they refresh", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NookPageNoDeps, { id, sealed: true, within: "browser" });

    const [find] = scene.subscriptions;
    scene
      .subscription(find!, found(1))
      .expectMount(RunNook({ id, version: 1, times: 1 }))
      .expectMount(playing)
      .expect(refresh)
      .toBeAbsent()
      .expect(loading)
      .toExist()
      .fire(frame, "load")
      .expect(loading)
      .toExist()
      .mounted(RunNook, RunNookMessage.HasAnswers())
      .expect(loading)
      .toBeAbsent();

    const [changes] = scene.subscriptions;
    scene
      .subscription(changes!, found(2))
      .expectMount(RunNook({ id, version: 1, times: 2 }))
      .click(refresh)
      .expectMount(RunNook({ id, version: 2, times: 2 }))
      .expectMount(playing)
      .expect(refresh)
      .toBeAbsent();
  }),
);

it.live("opens the nook again when its page reloads itself, but not for ever", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NookPageNoDeps, { id, sealed: true, within: "browser" });
    const running = RunNook({ id, version: 1, times: 1 });

    scene
      .subscription(scene.subscriptions[0]!, found(1))
      .expectMount(running)
      .expectMount(playing)
      .fire(frame, "load");
    for (const _ of [1, 2, 3]) {
      scene.fire(frame, "load").expectMount(running).expectMount(playing).fire(frame, "load");
    }
    scene.fire(frame, "load").fire(frame, "load");
  }),
);

it.live("leaves its bar to the app, except when there's a newer version", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NookPageNoDeps, { id, sealed: true, within: "app" });
    const bar = Locator.tag("header");

    scene
      .subscription(scene.subscriptions[0]!, found(1))
      .expectMount(RunNook({ id, version: 1, times: 1 }))
      .expectMount(playing)
      .expect(bar)
      .toBeAbsent()
      .fire(frame, "load");
    scene
      .subscription(scene.subscriptions[0]!, found(2))
      .expectMount(RunNook({ id, version: 1, times: 2 }))
      .expect(bar)
      .toHaveText("Refresh");
  }),
);

it.live("has a way back in Telegram, once they've gone further in", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(NookPageNoDeps, { id, sealed: true, within: "telegram" });
    const back = HtmlLocator.role("button", { name: "Back" });

    scene
      .subscription(scene.subscriptions[0]!, found(1))
      .expectMount(RunNook({ id, version: 1, times: 1 }))
      .expectMount(playing)
      .expect(Locator.tag("header"))
      .toBeAbsent()
      .subscription(scene.subscriptions[0]!, NookPageMessage.Moved({ inside: true }))
      .expect(back)
      .toExist()
      .expect(HtmlLocator.role("link", { name: "Back to Lumkin" }))
      .toBeAbsent();
  }),
);

it.live("says when there's no nook, or no safe way to show it", () =>
  Effect.gen(function* () {
    const gone = yield* HtmlScene.make(NookPageNoDeps, { id, sealed: true, within: "browser" });
    gone
      .subscription(gone.subscriptions[0]!, NookPageMessage.FoundNook({ nook: null }))
      .expect(status)
      .toHaveText("This nook isn't here any more.Back to Lumkin");

    const inTelegram = yield* HtmlScene.make(NookPageNoDeps, {
      id,
      sealed: true,
      within: "telegram",
    });
    inTelegram
      .subscription(inTelegram.subscriptions[0]!, NookPageMessage.FoundNook({ nook: null }))
      .expect(status)
      .toHaveText("This nook isn't here any more.");

    const old = yield* HtmlScene.make(NookPageNoDeps, { id, sealed: false, within: "browser" });
    old
      .subscription(old.subscriptions[0]!, found(1))
      .expect(status)
      .toHaveText("Update your browser to open nooks.Back to Lumkin");
  }),
);
