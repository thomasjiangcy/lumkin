import { expect, it } from "@effect/vitest";

import { cutPoint, promptSize } from "./compaction.ts";
import type { Event, NewEvent } from "./events.ts";

const log = (events: ReadonlyArray<NewEvent>): Array<Event> =>
  events.map((event, index) => ({ ...event, id: index + 1, threadId: 1, createdAt: 0 }));

const usage = { input: 1000, output: 100, cacheRead: 500, cacheWrite: 0 };
const text = (text: string) => ({ type: "text", text }) as const;
// About 250 tokens.
const long = "word ".repeat(200);

const input = (queueId: number, said: string): NewEvent => ({
  type: "input",
  data: { queueId, authorId: 1, receivedAt: 0, content: [text(said)] },
});

const responded = (
  content: Extract<NewEvent, { type: "model-responded" }>["data"]["content"],
): NewEvent => ({
  type: "model-responded",
  data: {
    api: "a",
    provider: "p",
    model: "m",
    content,
    usage,
    stopReason: content.some(({ type }) => type === "toolCall") ? "toolUse" : "stop",
  },
});

const call = { type: "toolCall", id: "ls", name: "shell", arguments: {} } as const;

const ran: ReadonlyArray<NewEvent> = [
  responded([call]),
  { type: "tool-started", data: { toolCallId: "ls", name: "shell", arguments: {} } },
  { type: "tool-finished", data: { toolCallId: "ls", content: [text(long)], isError: false } },
];

it("measures the prompt by the last reply, and estimates what came after it", () => {
  const events = log([input(1, "Hi."), responded([text("Hello.")]), input(2, long)]);

  expect(promptSize(events)).toBeGreaterThan(1600 + 250);
  expect(promptSize(events)).toBeLessThan(1600 + 300);
});

it("doesn't trust a reply from before the latest summary", () => {
  const events = log([
    input(1, long),
    responded([text("Hello.")]),
    input(2, "Hi again."),
    {
      type: "compacted",
      data: { upTo: 2, summary: "Said hello.", provider: "p", model: "m", usage },
    },
  ]);

  expect(promptSize(events)).toBeLessThan(50);
});

it("keeps a tool call with its result, cutting before a message or a reply", () => {
  const events = log([input(1, long), ...ran, responded([text("Done.")]), input(2, "Thanks.")]);

  // Keeping a little keeps the latest message.
  expect(cutPoint(events, 1)).toBe(5);
  // Keeping more takes in the reply with the call and its result, never its result alone.
  expect(cutPoint(events, 100)).toBe(1);
  // It never summarises nothing.
  expect(cutPoint(log([input(1, "Hi.")]), 1)).toBeUndefined();
});

it("summarises only what the latest summary didn't cover", () => {
  const events = log([
    input(1, long),
    responded([text("Hello.")]),
    {
      type: "compacted",
      data: { upTo: 1, summary: "Said hi.", provider: "p", model: "m", usage },
    },
    input(2, long),
  ]);

  expect(cutPoint(events, 1)).toBe(2);
});
