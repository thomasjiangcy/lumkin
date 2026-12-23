import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { AudioMessage, AudioPlayer, Sound } from "./audio-player.ts";

const props = { hash: "h1", name: null, seconds: 72, words: null, note: null };
const play = HtmlLocator.role("button", { name: "Play" });
const pause = HtmlLocator.role("button", { name: "Pause" });

it.live("plays and pauses, showing how far it is", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AudioPlayer, props);

    scene
      .expectMount(Sound({ playing: false }))
      .expect(Locator.text("1:12"))
      .toHaveCount(1)
      .click(play)
      .expectMount(Sound({ playing: true }))
      .mounted(Sound, AudioMessage.Played({ seconds: 5.8 }))
      .expect(Locator.text("0:05"))
      .toHaveCount(1)
      .click(pause)
      .expectMount(Sound({ playing: false }))
      .mounted(Sound, AudioMessage.Stopped({ seconds: 6 }))
      .expect(Locator.text("0:06"))
      .toHaveCount(1);
  }),
);

it.live("goes back to the start when it ends", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AudioPlayer, props);

    scene
      .expectMount(Sound({ playing: false }))
      .click(play)
      .expectMount(Sound({ playing: true }))
      .mounted(Sound, AudioMessage.Played({ seconds: 71 }))
      .mounted(Sound, AudioMessage.Stopped({ seconds: 0 }))
      .expectMount(Sound({ playing: false }))
      .expect(Locator.text("1:12"))
      .toHaveCount(1);
  }),
);

it.live("says when it couldn't be played, until it's tried again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AudioPlayer, props);
    const failed = Locator.text("Couldn't play this.");

    scene
      .expectMount(Sound({ playing: false }))
      .click(play)
      .expectMount(Sound({ playing: true }))
      .mounted(Sound, AudioMessage.Failed())
      .expect(failed)
      .toHaveCount(1)
      .click(play)
      .expect(failed)
      .toBeAbsent();
  }),
);

it.live("learns how long it is when it wasn't told, and names the file it plays", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(AudioPlayer, {
      ...props,
      name: "interview.mp3",
      seconds: null,
    });

    scene
      .expect(HtmlLocator.role("link", { name: "Download interview.mp3" }))
      .toHaveCount(1)
      .expect(Locator.text("30:34"))
      .toBeAbsent()
      .mounted(Sound, AudioMessage.Measured({ seconds: 1834.6 }))
      .expect(Locator.text("30:34"))
      .toHaveCount(1);
  }),
);

it.live("shows what was said, folding it when it's long", () =>
  Effect.gen(function* () {
    const more = HtmlLocator.role("button", { name: "Show all" });
    const short = yield* HtmlScene.make(AudioPlayer, { ...props, words: "Dinner at seven?" });
    const long = yield* HtmlScene.make(AudioPlayer, {
      ...props,
      words: "And the cake. ".repeat(20),
    });

    short
      .expectMount(Sound({ playing: false }))
      .expect(Locator.text("Dinner at seven?"))
      .toHaveCount(1)
      .expect(more)
      .toBeAbsent();
    long
      .expectMount(Sound({ playing: false }))
      .expect(more)
      .toHaveAttribute("aria-expanded", "false")
      .click(more)
      .expect(HtmlLocator.role("button", { name: "Show less" }))
      .toHaveAttribute("aria-expanded", "true");
  }),
);
