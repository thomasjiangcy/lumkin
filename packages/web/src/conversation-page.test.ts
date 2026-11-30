import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { ConversationPage } from "./conversation-page.ts";

const props = { now: Date.UTC(2026, 10, 30, 23), timeZone: "Asia/Tokyo" };
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const asked = {
  type: "input" as const,
  data: {
    queueId: 1,
    receivedAt: props.now,
    content: [{ type: "text" as const, text: "What's in my notes?" }],
  },
};

const thread = {
  waiting: [],
  events: [
    { ...asked, id: 1, threadId: 1, createdAt: props.now },
    {
      type: "model-responded" as const,
      data: {
        api: "a",
        provider: "p",
        model: "m",
        content: [
          { type: "toolCall" as const, id: "call-1", name: "shell", arguments: { command: "ls" } },
        ],
        usage,
        stopReason: "toolUse" as const,
      },
      id: 2,
      threadId: 1,
      createdAt: props.now,
    },
    {
      type: "tool-finished" as const,
      data: {
        toolCallId: "call-1",
        content: [{ type: "text" as const, text: "trip.md" }],
        isError: false,
      },
      id: 3,
      threadId: 1,
      createdAt: props.now,
    },
  ],
};

const tool = HtmlLocator.role("button", { name: "Ran ls" });
const output = Locator.text("trip.md");

it.live("greets the owner before anything has been said", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .loaded("thread", { events: [], waiting: [] })
      .expect(HtmlLocator.role("heading"))
      .toHaveText("Good morning.");
  }),
);

it.live("opens a tool's line to show what it gave back, and closes it again", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(ConversationPage, props);

    scene
      .loaded("thread", thread)
      .expect(output)
      .toBeAbsent()
      .click(tool)
      .expect(tool)
      .toHaveAttributes({ "aria-expanded": "true" })
      .expect(output)
      .toHaveCount(1)
      .click(tool)
      .expect(output)
      .toBeAbsent();
  }),
);
