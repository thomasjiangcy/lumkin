import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ConnectSearch,
  DeclineAsks,
  ReadParallelStatus,
  SearchAskEvents,
  SearchAskMessage,
  SearchAskNoDeps,
  UseFreeSearch,
} from "./search-ask.ts";

const props = {
  id: "ask-call-search",
  thread: 3,
  toolCallIds: ["call-search", "call-search-2"],
};

const opened = (ranOut: boolean) =>
  Effect.map(HtmlScene.make(SearchAskNoDeps, props), (scene) =>
    scene
      .expectExact(ReadParallelStatus.make({}))
      .resolve(ReadParallelStatus, SearchAskMessage.SucceededReadParallelStatus({ ranOut })),
  );

const keyBox = HtmlLocator.placeholder("Paste your Parallel API key");
const connect = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });
const useKey = HtmlLocator.role("button", { name: "use an API key" });
const signIn = HtmlLocator.role("link", { name: "Sign in to Parallel" });
const openAgain = HtmlLocator.role("link", { name: "Open Parallel again" });
const finish = Locator.text("Finish signing in on Parallel's page, in the other tab.");
const free = HtmlLocator.role("button", { name: "Search with Parallel" });

it.live(
  "asks before searching with Parallel's free tier, and goes on once the owner says yes",
  () =>
    Effect.gen(function* () {
      const scene = yield* opened(false);

      scene
        .expect(Locator.text("Search the web with Parallel?"))
        .toHaveCount(1)
        .expect(keyBox)
        .toBeAbsent()
        .click(free)
        .expectExact(UseFreeSearch.make({}))
        .expect(HtmlLocator.role("button", { name: "Starting…" }))
        .toBeDisabled()
        .resolve(UseFreeSearch, SearchAskMessage.FailedUseFreeSearch())
        .expect(HtmlLocator.role("alert"))
        .toHaveText("That didn't go through. Check your connection, and try again.")
        .click(free)
        .expectExact(UseFreeSearch.make({}))
        .resolve(UseFreeSearch, SearchAskMessage.SucceededUseFreeSearch())
        .emitted(SearchAskEvents.Connected());
    }),
);

it.live("offers a key when the free searches ran out, and goes back from it", () =>
  Effect.gen(function* () {
    const scene = yield* opened(true);

    scene
      .expect(Locator.text("Parallel's free searches ran out for now"))
      .toHaveCount(1)
      .expect(free)
      .toBeAbsent()
      .click(useKey)
      .expect(Locator.text("Use a Parallel API key"))
      .toHaveCount(1)
      .click(HtmlLocator.role("button", { name: "Back" }))
      .expect(Locator.text("Parallel's free searches ran out for now"))
      .toHaveCount(1);
  }),
);

it.live("signs in to Parallel in another tab when the free searches ran out", () =>
  Effect.gen(function* () {
    const scene = yield* opened(true);

    scene
      .expect(signIn)
      .toHaveAttribute("href", "/connections/parallel/start")
      .expect(signIn)
      .toHaveAttribute("target", "_blank")
      .expect(finish)
      .toBeAbsent()
      .click(signIn)
      .expect(finish)
      .toHaveCount(1)
      .expect(signIn)
      .toBeAbsent()
      .expect(openAgain)
      .toHaveAttribute("href", "/connections/parallel/start")
      .expect(useKey)
      .toBeAbsent();
  }),
);

it.live("offers to sign in to Parallel the first time too", () =>
  Effect.gen(function* () {
    const scene = yield* opened(false);

    scene
      .click(HtmlLocator.role("link", { name: "Sign in" }))
      .expect(finish)
      .toHaveCount(1)
      .expect(openAgain)
      .toHaveAttribute("href", "/connections/parallel/start")
      .expect(free)
      .toBeAbsent();
  }),
);

it.live("asks for a Parallel key, and says it's connected once Parallel takes it", () =>
  Effect.gen(function* () {
    const scene = yield* opened(false);

    scene
      .click(useKey)
      .expect(Locator.text("Use a Parallel API key"))
      .toHaveCount(1)
      .expect(HtmlLocator.role("link", { name: "Get a key from Parallel" }))
      .toHaveAttribute("href", "https://platform.parallel.ai")
      .expect(connect)
      .toBeDisabled()
      .type(keyBox, "pk-wrong")
      .click(connect)
      .expectExact(ConnectSearch.make({ key: "pk-wrong" }))
      .expect(HtmlLocator.role("button", { name: "Connecting…" }))
      .toBeDisabled()
      .expect(keyBox)
      .toBeDisabled()
      .resolve(ConnectSearch, SearchAskMessage.FailedConnectSearch({ failure: "refused" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText(
        "Parallel didn't accept that key. Copy it again from Parallel, and paste it here.",
      )
      .expect(keyBox)
      .toHaveValue("pk-wrong")
      .type(keyBox, "pk-right")
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .click(connect)
      .expectExact(ConnectSearch.make({ key: "pk-right" }))
      .resolve(ConnectSearch, SearchAskMessage.SucceededConnectSearch())
      .emitted(SearchAskEvents.Connected());
  }),
);

it.live("says when Parallel didn't answer, or the key didn't reach Lumkin", () =>
  Effect.gen(function* () {
    const scene = yield* opened(false);

    scene
      .click(useKey)
      .type(keyBox, "pk-right")
      .click(connect)
      .expectExact(ConnectSearch.make({ key: "pk-right" }))
      .resolve(ConnectSearch, SearchAskMessage.FailedConnectSearch({ failure: "unavailable" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("Parallel didn't answer. Try again in a moment.")
      .click(connect)
      .expectExact(ConnectSearch.make({ key: "pk-right" }))
      .resolve(ConnectSearch, SearchAskMessage.FailedConnectSearch({ failure: "failed" }))
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.");
  }),
);

it.live("goes on without searching when the owner says not now, for every search waiting", () =>
  Effect.gen(function* () {
    const scene = yield* opened(false);

    scene
      .click(notNow)
      .expectExact(DeclineAsks.make({ thread: 3, toolCallIds: ["call-search", "call-search-2"] }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineAsks, SearchAskMessage.FailedDeclineAsks())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(notNow)
      .expectExact(DeclineAsks.make({ thread: 3, toolCallIds: ["call-search", "call-search-2"] }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .resolve(DeclineAsks, SearchAskMessage.SucceededDeclineAsks());
  }),
);

it.live(
  "shows nothing until it knows what to offer, and tries again when Lumkin didn't answer",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(SearchAskNoDeps, props);

      scene
        .expectExact(ReadParallelStatus.make({}))
        .expect(notNow)
        .toBeAbsent()
        .resolve(ReadParallelStatus, SearchAskMessage.FailedReadParallelStatus())
        .expect(HtmlLocator.role("alert"))
        .toHaveText("Lumkin didn't answer. Check your connection, and try again.")
        .click(HtmlLocator.role("button", { name: "Try again" }))
        .expectExact(ReadParallelStatus.make({}))
        .expect(HtmlLocator.role("button", { name: "Trying…" }))
        .toBeDisabled()
        .resolve(
          ReadParallelStatus,
          SearchAskMessage.SucceededReadParallelStatus({ ranOut: false }),
        )
        .expect(free)
        .toHaveCount(1);
    }),
);
