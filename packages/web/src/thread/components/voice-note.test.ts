import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { Sound, VoiceNote, VoiceNoteMessage } from "./voice-note.ts";

const props = { hash: "h1", seconds: 72 };
const play = HtmlLocator.role("button", { name: "Play" });
const pause = HtmlLocator.role("button", { name: "Pause" });

it.live("plays and pauses, showing how far it is", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VoiceNote, props);

    scene
      .expectMount(Sound({ playing: false }))
      .expect(Locator.text("1:12"))
      .toHaveCount(1)
      .click(play)
      .expectMount(Sound({ playing: true }))
      .mounted(Sound, VoiceNoteMessage.Played({ seconds: 5.8 }))
      .expect(Locator.text("0:05"))
      .toHaveCount(1)
      .click(pause)
      .expectMount(Sound({ playing: false }))
      .mounted(Sound, VoiceNoteMessage.Stopped({ seconds: 6 }))
      .expect(Locator.text("0:06"))
      .toHaveCount(1);
  }),
);

it.live("goes back to the start when it ends", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VoiceNote, props);

    scene
      .expectMount(Sound({ playing: false }))
      .click(play)
      .expectMount(Sound({ playing: true }))
      .mounted(Sound, VoiceNoteMessage.Played({ seconds: 71 }))
      .mounted(Sound, VoiceNoteMessage.Stopped({ seconds: 0 }))
      .expectMount(Sound({ playing: false }))
      .expect(Locator.text("1:12"))
      .toHaveCount(1);
  }),
);

it.live("says when it couldn't be played, until it's tried again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VoiceNote, props);
    const failed = Locator.text("Couldn't play this.");

    scene
      .expectMount(Sound({ playing: false }))
      .click(play)
      .expectMount(Sound({ playing: true }))
      .mounted(Sound, VoiceNoteMessage.Failed())
      .expect(failed)
      .toHaveCount(1)
      .click(play)
      .expect(failed)
      .toBeAbsent();
  }),
);
