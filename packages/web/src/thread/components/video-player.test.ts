import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { Screen, VideoMessage, VideoPlayer } from "./video-player.ts";

const props = {
  hash: "h1",
  name: "walk.mov",
  seconds: 74,
  dimensions: { width: 1080, height: 1920 },
  below: "1:14 · 8.8 MB",
  words: null,
  note: null,
};
const still = { playing: false, sought: null, full: false };
const position = HtmlLocator.role("slider", { name: "Position" });
const button = (name: string) => HtmlLocator.role("button", { name });

it.live("plays and pauses, showing how far it is", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VideoPlayer, props);

    scene
      .expectMount(Screen(still))
      .expect(Locator.text("1:14"))
      .toHaveCount(1)
      .click(button("Play"))
      .expectMount(Screen({ ...still, playing: true }))
      .mounted(Screen, VideoMessage.Played({ seconds: 5.8 }))
      .expect(position)
      .toHaveAttributes({ "aria-valuetext": "0:05 of 1:14" })
      .click(button("Pause"))
      .expectMount(Screen(still))
      .mounted(Screen, VideoMessage.Stopped({ seconds: 6 }))
      .expect(Locator.text("0:06"))
      .toHaveCount(1);
  }),
);

it.live("has its shape before it loads", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VideoPlayer, props);

    scene
      .expectMount(Screen(still))
      .expect(HtmlLocator.role("group", { name: "walk.mov" }))
      .toHaveStyle({ "--width": "1080", "--height": "1920" });
  }),
);

it.live("goes to where the timeline is dragged", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VideoPlayer, props);

    scene
      .expectMount(Screen(still))
      .type(position, "30")
      .expectMount(Screen({ ...still, sought: 30 }))
      .expect(position)
      .toHaveAttributes({ "aria-valuetext": "0:30 of 1:14" });
  }),
);

it.live("says when it's waiting for more of the video", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VideoPlayer, props);
    const player = HtmlLocator.role("group", { name: "walk.mov" });

    scene
      .expectMount(Screen(still))
      .click(button("Play"))
      .expectMount(Screen({ ...still, playing: true }))
      .mounted(Screen, VideoMessage.Waited())
      .expect(player)
      .toHaveAttributes({ "aria-busy": "true" })
      .mounted(Screen, VideoMessage.Resumed())
      .expect(player)
      .toHaveAttributes({ "aria-busy": "false" });
  }),
);

it.live("fills the screen, until it's left", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VideoPlayer, props);

    scene
      .expectMount(Screen(still))
      .click(button("Full screen"))
      .expectMount(Screen({ ...still, full: true }))
      .mounted(Screen, VideoMessage.LeftFull())
      .expectMount(Screen(still))
      .expect(button("Full screen"))
      .toHaveCount(1);
  }),
);

it.live("offers a video that plays as a download too", () =>
  Effect.gen(function* () {
    const link = HtmlLocator.role("link", { name: "Download walk.mov" });

    (yield* HtmlScene.make(VideoPlayer, props))
      .expectMount(Screen(still))
      .expect(link)
      .toHaveAttributes({ href: "/files/h1?name=walk.mov", download: "walk.mov" });
    (yield* HtmlScene.make(VideoPlayer, { ...props, name: null }))
      .expectMount(Screen(still))
      .expect(HtmlLocator.role("link", { name: "Download Video" }))
      .toHaveAttributes({ href: "/files/h1?name=Video", download: "Video" });
  }),
);

it.live("offers the file when the browser can't play it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(VideoPlayer, props);

    scene
      .expectMount(Screen(still))
      .mounted(Screen, VideoMessage.Failed())
      .expect(HtmlLocator.role("link", { name: "Download walk.mov" }))
      .toHaveAttributes({ href: "/files/h1?name=walk.mov", download: "walk.mov" })
      .expect(position)
      .toBeAbsent();
  }),
);
