import { Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing";
import { Locator, TestHost } from "@effect/ui/testing";
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import { ReadOutput } from "#queries/read-output.ts";
import {
  SendMessage,
  StopTurn,
  ThreadView,
  ThreadViewEvents,
  UploadFile,
} from "#thread/components/thread-view.ts";
import { ReadAgain } from "#thread/components/tool-output.ts";
import { uuid } from "#workbench/uuid.ts";
import { layer } from "./thread-page.cases.ts";
import { PageRoute, ThreadPage, ThreadPageMessage } from "./thread-page.ts";

const at = (url: string) => Option.getOrThrow(PageRoute.parse(url));
const props = (url: string) => ({
  route: at(url),
  now: Date.UTC(2026, 10, 30, 23),
  timeZone: "Asia/Tokyo",
  enterSends: true,
  origin: "https://lumkin.example",
});
const panel = HtmlLocator.role("region", { name: "Thread" });
const close = HtmlLocator.role("button", { name: "Close the thread" });
const others = Layer.mergeAll(
  ReadOutput.layer,
  ReadAgain.layer,
  SendMessage.layer,
  UploadFile.layer,
  StopTurn.layer,
).pipe(Layer.provide(FetchHttpClient.layer));
const away = Locator.attr("inert");

it.live("opens a thread from its line in main, and goes back to main when it's closed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadPage, props("/"));
    scene.loaded("nooks", []);
    const [route] = scene.subscriptions;
    const main = at("/");

    scene
      .expect(panel)
      .toBeAbsent()
      .childEmit(ThreadView, "main", ThreadViewEvents.OpenedThread({ id: uuid(2) }))
      .expectExact(
        Router.patchSearch(
          PageRoute,
          main,
          { thread: uuid(2), on: undefined },
          { history: "push" },
        ),
      )
      .resolve(Router.PatchSearch, "navigated")
      .subscription(route!, ThreadPageMessage.ChangedRoute({ route: at(`/?thread=${uuid(2)}`) }))
      .expect(panel)
      .toHaveCount(1)
      .expect(away)
      .toBeAbsent()
      .click(close)
      .expectExact(Router.Back.make({}))
      .resolve(Router.Back, "navigated")
      .subscription(route!, ThreadPageMessage.ChangedRoute({ route: main }))
      .expect(away)
      .toHaveCount(1);
  }),
);

it.live("opens the thread its address names, and closes it in place", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadPage, props(`/?thread=${uuid(3)}`));
    scene.loaded("nooks", []);

    scene
      .expect(panel)
      .toHaveCount(1)
      .click(close)
      .expectExact(
        Router.patchSearch(PageRoute, at(`/?thread=${uuid(3)}`), {
          thread: undefined,
          on: undefined,
        }),
      )
      .resolve(Router.PatchSearch, "navigated");
  }),
);

it.live("swaps one open thread for another in the same place in history", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadPage, props(`/?thread=${uuid(2)}`));
    scene.loaded("nooks", []);

    scene
      .childEmit(ThreadView, "main", ThreadViewEvents.OpenedThread({ id: uuid(3) }))
      .expectExact(
        Router.patchSearch(
          PageRoute,
          at(`/?thread=${uuid(2)}`),
          { thread: uuid(3), on: undefined },
          { history: "replace" },
        ),
      )
      .resolve(Router.PatchSearch, "navigated")
      .childEmit(ThreadView, "main", ThreadViewEvents.OpenedThread({ id: uuid(2) }));
  }),
);

it.live("opens a reply with no thread empty, and starts it in the same place in history", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ThreadPage, props("/"));
    scene.loaded("nooks", []);
    const [route] = scene.subscriptions;

    scene
      .childEmit(ThreadView, "main", ThreadViewEvents.OpenedReply({ eventId: uuid(6) }))
      .expectExact(
        Router.patchSearch(
          PageRoute,
          at("/"),
          { thread: undefined, on: uuid(6) },
          { history: "push" },
        ),
      )
      .resolve(Router.PatchSearch, "navigated")
      .subscription(route!, ThreadPageMessage.ChangedRoute({ route: at(`/?on=${uuid(6)}`) }))
      .expect(panel)
      .toHaveCount(1)
      .childEmit(ThreadView, `on-${uuid(6)}`, ThreadViewEvents.StartedThread({ id: uuid(4) }))
      .expectExact(
        Router.patchSearch(PageRoute, at(`/?on=${uuid(6)}`), { thread: uuid(4), on: undefined }),
      )
      .resolve(Router.PatchSearch, "navigated")
      .subscription(route!, ThreadPageMessage.ChangedRoute({ route: at(`/?thread=${uuid(4)}`) }))
      .childEmit(ThreadView, `on-${uuid(6)}`, ThreadViewEvents.StartedThread({ id: uuid(4) }))
      .click(close)
      .expectExact(Router.Back.make({}))
      .resolve(Router.Back, "navigated");
  }),
);

it.live(
  "marks main as read while it's in front, and the open thread instead while there's one",
  () =>
    Effect.gen(function* () {
      const readAt = Effect.fnUntraced(function* (url: string) {
        const read: Array<string> = [];

        yield* HtmlPlay.make(ThreadPage, props(url)).pipe(
          Effect.flatMap((play) => play.expect(HtmlLocator.role("main")).toExist()),
          Effect.scoped,
          Effect.provide([TestHost.layer(), others, layer(url, (thread) => read.push(thread))]),
        );

        return read;
      });

      expect(yield* readAt("/")).toEqual(["main"]);
      expect(yield* readAt(`/?thread=${uuid(4)}`)).toEqual([uuid(4)]);
    }),
);

it("shows main for a thread it can't read, and leaves other pages to the browser", () => {
  expect(at("/?thread=nonsense")).toEqual(at("/"));
  expect(Option.isNone(PageRoute.parse("/nooks"))).toBe(true);
  expect(Option.isNone(PageRoute.parse(`/asks/${uuid(1)}`))).toBe(true);
});
