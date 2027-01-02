import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import type { Disconnecting } from "@lumkin/api";
import { uuid } from "#workbench/uuid.ts";

import { DeclineAsk } from "./ask.ts";
import { ConfirmAskMessage, ConfirmAskNoDeps, AcceptAsk } from "./confirm-ask.ts";

const props = {
  id: "ask-call-switch",
  thread: uuid(3),
  toolCallId: "call-switch",
  asked: { kind: "switch-model" as const, to: { provider: "chatgpt_plan" as const, name: null } },
};
const calls = { thread: uuid(3), toolCallId: "call-switch" };

const switchTo = HtmlLocator.role("button", { name: "Switch" });
const disconnect = HtmlLocator.role("button", { name: "Disconnect" });
const notNow = HtmlLocator.role("button", { name: "Not now" });
const alert = HtmlLocator.role("alert");

it.live("says what switching costs, and switches once the owner says so", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConfirmAskNoDeps, props);

    scene
      .expect(HtmlLocator.role("form", { name: "Switch to your ChatGPT plan?" }))
      .toHaveCount(1)
      .expect(
        Locator.text(
          "Lumkin thinks with it in every thread. Each thread's next reply reads it without the cache, which uses more of your plan.",
        ),
      )
      .toHaveCount(1)
      .click(switchTo)
      .expectExact(AcceptAsk.make({ ...calls, kind: "switch-model" }))
      .expect(HtmlLocator.role("button", { name: "Switching…" }))
      .toBeDisabled()
      .resolve(AcceptAsk, ConfirmAskMessage.FailedAccept())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(switchTo)
      .expectExact(AcceptAsk.make({ ...calls, kind: "switch-model" }))
      .resolve(AcceptAsk, ConfirmAskMessage.SucceededAccept())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Switched")
      .expect(switchTo)
      .toBeAbsent();
  }),
);

it.live("says an API key costs more", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConfirmAskNoDeps, {
      ...props,
      asked: { kind: "switch-model", to: { provider: "openai_api", name: null } },
    });

    scene
      .expect(
        Locator.text(
          "Lumkin thinks with it in every thread. Each thread's next reply reads it without the cache, which costs more.",
        ),
      )
      .toHaveCount(1);
  }),
);

it.live("goes on with the model Lumkin has when the owner says not now", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConfirmAskNoDeps, props);

    scene
      .click(notNow)
      .expectExact(DeclineAsk.make(calls))
      .expect(HtmlLocator.role("button", { name: "Skipping…" }))
      .toBeDisabled()
      .expect(switchTo)
      .toBeDisabled()
      .resolve(DeclineAsk, true);
  }),
);

it.live("names the model when it's another of the provider's", () =>
  Effect.gen(function* () {
    const named = yield* HtmlScene.make(ConfirmAskNoDeps, {
      ...props,
      asked: { kind: "switch-model", to: { provider: "claude_plan", name: "claude-sonnet-5-5" } },
    });

    named.expect(HtmlLocator.role("form", { name: "Switch to claude-sonnet-5-5?" })).toHaveCount(1);

    const own = yield* HtmlScene.make(ConfirmAskNoDeps, {
      ...props,
      asked: { kind: "switch-model", to: { provider: "claude_plan", name: "" } },
    });

    own
      .expect(HtmlLocator.role("form", { name: "Switch back to your Claude plan's own model?" }))
      .toHaveCount(1);
  }),
);

const disconnecting = (from: (typeof Disconnecting)["Type"]) =>
  HtmlScene.make(ConfirmAskNoDeps, { ...props, asked: { kind: "disconnect", from } });

it.live("says what disconnecting a Google account ends, and disconnects it once told to", () =>
  Effect.gen(function* () {
    const scene = yield* disconnecting({
      kind: "google",
      account: "ana@example.com",
      usedByOthers: false,
    });

    scene
      .expect(HtmlLocator.role("form", { name: "Disconnect ana@example.com?" }))
      .toHaveCount(1)
      .click(disconnect)
      .expectExact(AcceptAsk.make({ ...calls, kind: "disconnect" }))
      .expect(HtmlLocator.role("button", { name: "Disconnecting…" }))
      .toBeDisabled()
      .resolve(AcceptAsk, ConfirmAskMessage.FailedAccept())
      .expect(alert)
      .toHaveText("That didn't go through. Check your connection, and try again.")
      .click(disconnect)
      .expectExact(AcceptAsk.make({ ...calls, kind: "disconnect" }))
      .resolve(AcceptAsk, ConfirmAskMessage.SucceededAccept())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Disconnected");
  }),
);

it.live("asks before removing a machine, and removes it once told to", () =>
  Effect.gen(function* () {
    (yield* disconnecting({ kind: "machine", id: uuid(3), name: "optiplex" }))
      .expect(HtmlLocator.role("form", { name: "Remove optiplex?" }))
      .toHaveCount(1)
      .click(HtmlLocator.role("button", { name: "Remove" }))
      .expectExact(AcceptAsk.make({ ...calls, kind: "disconnect" }))
      .resolve(AcceptAsk, ConfirmAskMessage.SucceededAccept())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Removed");
  }),
);

it.live("says what stops when a credential is removed", () =>
  Effect.gen(function* () {
    const from = { variable: "PLANNER_TOKEN", group: null, name: "Planner token" };

    (yield* disconnecting({ kind: "credential", ...from }))
      .expect(HtmlLocator.role("form", { name: "Remove Planner token?" }))
      .toHaveCount(1)
      .expect(Locator.text("Anything that uses it stops working. It stays valid where you got it."))
      .toExist()
      .expect(HtmlLocator.role("button", { name: "Remove" }))
      .toHaveCount(1);
  }),
);

it.live("says what Lumkin thinks with once a model is disconnected", () =>
  Effect.gen(function* () {
    const model = { kind: "model" as const, provider: "openai_api" as const };
    const replaced = yield* disconnecting({ ...model, inUse: true, next: "claude_plan" });
    const unused = yield* disconnecting({ ...model, inUse: false, next: "claude_plan" });
    const only = yield* disconnecting({ ...model, inUse: true, next: null });

    replaced
      .expect(
        Locator.text(
          "Lumkin will think with your Claude plan instead. Each thread's next reply reads it without the cache, which uses more of your plan.",
        ),
      )
      .toHaveCount(1)
      .expect(HtmlLocator.role("form", { name: "Disconnect your OpenAI API key?" }))
      .toHaveCount(1);
    unused
      .expect(Locator.text("Lumkin isn't using it now, so its replies don't change."))
      .toHaveCount(1);
    only
      .expect(
        Locator.text(
          "It's the only one connected, so Lumkin can't reply anywhere until you connect another.",
        ),
      )
      .toHaveCount(1);
  }),
);

it.live("says whose key it forgets when the owner disconnects Parallel", () =>
  Effect.gen(function* () {
    const note = Locator.text(
      "Lumkin forgets your Parallel key. The key itself still works until you delete it at Parallel.",
    );

    (yield* disconnecting({ kind: "search", withKey: true })).expect(note).toHaveCount(1);
  }),
);

it.live("turns off transcription, and says whose token Lumkin forgets", () =>
  Effect.gen(function* () {
    const token = Locator.text(
      "Lumkin forgets your Cloudflare token. The token itself still works until you delete it at Cloudflare.",
    );
    const turnOff = HtmlLocator.role("button", { name: "Turn off" });

    (yield* disconnecting({ kind: "transcription", keyFor: "cloudflare_workers_ai" }))
      .expect(token)
      .toHaveCount(1);
    (yield* disconnecting({ kind: "transcription", keyFor: null }))
      .expect(HtmlLocator.role("form", { name: "Turn off transcription?" }))
      .toHaveCount(1)
      .expect(token)
      .toHaveCount(0)
      .click(turnOff)
      .expectExact(AcceptAsk.make({ ...calls, kind: "disconnect" }))
      .resolve(AcceptAsk, ConfirmAskMessage.SucceededAccept())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Turned off");
  }),
);

it.live("says who'll see what, and shares it once allowed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConfirmAskNoDeps, {
      ...props,
      asked: {
        kind: "share",
        what: { kind: "calendar", id: uuid(2), name: "Family", level: "edit", newEventsHere: true },
        with: { kind: "group", id: uuid(3), name: "Weekend trip" },
      },
    });

    scene
      .expect(HtmlLocator.role("form", { name: "Share the Family calendar with Weekend trip?" }))
      .toHaveCount(1)
      .expect(
        Locator.text(
          "Everyone there can see and change its events. The group's new events go on it too.",
        ),
      )
      .toHaveCount(1)
      .click(HtmlLocator.role("button", { name: "Allow" }))
      .expectExact(AcceptAsk.make({ ...calls, kind: "share" }))
      .resolve(AcceptAsk, ConfirmAskMessage.SucceededAccept())
      .expect(HtmlLocator.role("status"))
      .toHaveText("Shared");
  }),
);

it.live("says what happens to image generation when its provider is disconnected", () =>
  Effect.gen(function* () {
    const google = {
      kind: "model" as const,
      provider: "google_api" as const,
      inUse: false,
      next: "claude_plan" as const,
    };

    (yield* disconnecting({ ...google, imagesFrom: null }))
      .expect(
        Locator.text(
          "Lumkin isn't using it now, so its replies don't change. Lumkin can't generate images until you connect another provider for it.",
        ),
      )
      .toHaveCount(1);
  }),
);
