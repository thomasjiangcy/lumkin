import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { uuid } from "#workbench/uuid.ts";

import { ConnectSearch, DeclineAsk, SearchAskMessage, SearchAskNoDeps } from "./search-ask.ts";

const props = {
  id: "ask-call-search",
  thread: uuid(3),
  toolCallId: "call-search",
};

const opened = HtmlScene.make(SearchAskNoDeps, props);

const keyBox = HtmlLocator.placeholder("Paste your Parallel API key");
const connect = HtmlLocator.role("button", { name: "Connect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });
const setUp = HtmlLocator.role("button", { name: "Set it up" });
const back = HtmlLocator.role("button", { name: "Back" });
const useKey = HtmlLocator.role("button", { name: "use an API key" });
const signIn = HtmlLocator.role("link", { name: "Sign in" });
const openAgain = HtmlLocator.role("link", { name: "Open Parallel again" });
const finish = Locator.text("Finish signing in on Parallel's page.");

it.live("offers more searches without naming the service until the owner sets it up", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .expect(Locator.text("Get more web searches"))
      .toHaveCount(1)
      .expect(useKey)
      .toBeAbsent()
      .click(setUp)
      .expect(Locator.text("Sign in to Parallel"))
      .toHaveCount(1)
      .click(useKey)
      .expect(Locator.text("Use a Parallel API key"))
      .toHaveCount(1)
      .click(back)
      .expect(Locator.text("Sign in to Parallel"))
      .toHaveCount(1)
      .click(back)
      .expect(Locator.text("Get more web searches"))
      .toHaveCount(1);
  }),
);

it.live("signs in to Parallel in another tab", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(setUp)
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

it.live("asks for a Parallel key, and says it's connected once Parallel takes it", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(setUp)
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
      .expect(keyBox)
      .toHaveValue("");
  }),
);

it.live("says when Parallel didn't answer, or the key didn't reach Lumkin", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(setUp)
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

it.live("goes on without searching when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* opened;

    scene
      .click(notNow)
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-search" }))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .resolve(DeclineAsk, SearchAskMessage.FailedDeclineAsk())
      .expect(HtmlLocator.role("alert"))
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(notNow)
      .expectExact(DeclineAsk.make({ thread: uuid(3), toolCallId: "call-search" }))
      .expect(HtmlLocator.role("alert"))
      .toBeAbsent()
      .resolve(DeclineAsk, SearchAskMessage.SucceededDeclineAsk());
  }),
);
