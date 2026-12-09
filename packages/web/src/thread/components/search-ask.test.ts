import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import {
  ConnectSearch,
  DeclineAsks,
  SearchAskEvents,
  SearchAskMessage,
  SearchAskNoDeps,
} from "./search-ask.ts";

const props = { id: "ask-call-search", thread: 3, toolCallIds: ["call-search", "call-search-2"] };

const keyBox = HtmlLocator.placeholder("Paste your Parallel API key");
const connect = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });

it.live("asks for a Parallel key, and says it's connected once Parallel takes it", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(SearchAskNoDeps, props);

    scene
      .expect(Locator.text("Connect web search to look this up"))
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
    const scene = yield* HtmlScene.make(SearchAskNoDeps, props);

    scene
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
    const scene = yield* HtmlScene.make(SearchAskNoDeps, props);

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
