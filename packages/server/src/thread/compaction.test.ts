import { expect, it } from "@effect/vitest";

import { covered, cutPoint, promptSize } from "./compaction.ts";
import type { Event, NewEvent } from "./events.ts";

const log = (events: ReadonlyArray<NewEvent>): Array<Event> =>
  events.map((event, index) => ({
    ...event,
    id: String(index + 1),
    seq: index + 1,
    threadId: "main",
    createdAt: 0,
  }));

const usage = { input: 1000, output: 100, cacheRead: 500, cacheWrite: 0 };
const text = (text: string) => ({ type: "text", text }) as const;
const long = "word ".repeat(200);

const input = (queueId: number, said: string): NewEvent => ({
  type: "input",
  data: { queueId: String(queueId), authorId: "1", receivedAt: 0, content: [text(said)] },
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

const call = { type: "toolCall", id: "ls", name: "workspace__shell", arguments: {} } as const;

const ran: ReadonlyArray<NewEvent> = [
  responded([call]),
  { type: "tool-started", data: { toolCallId: "ls", name: "workspace__shell", arguments: {} } },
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

  expect(cutPoint(events, 1)).toBe(5);
  expect(cutPoint(events, 100)).toBe(1);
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

it("counts the notes added beside a message, but not the search that found them", () => {
  const found = (texts: ReadonlyArray<string>, closest: number): NewEvent => ({
    type: "notes-found",
    data: {
      messageId: "1",
      added: texts.map((text) => ({
        id: "n",
        text,
        from: null,
        until: null,
        ended: false,
        saidBy: [null],
        saidOn: "2026-12-01",
      })),
      search: {
        by: "meaning",
        milliseconds: 1,
        closest: Array.from({ length: closest }, () => ({ id: "n", score: 0.5 })),
      },
    },
  });

  expect(promptSize(log([found([], 50)]))).toBeLessThan(5);
  expect(promptSize(log([found([long], 0)]))).toBeGreaterThan(250);
});

it("summarises with what the thread started with, even when that comes after the cut", () => {
  const compacted: NewEvent = {
    type: "compacted",
    data: { upTo: 1, summary: "Said hi.", provider: "p", model: "m", usage },
  };
  const instructions: NewEvent = { type: "instructions", data: { sections: [], tools: {} } };
  const pinned: NewEvent = { type: "pinned-notes", data: { notes: [] } };
  const events = log([
    input(1, "Hi."),
    instructions,
    pinned,
    responded([text("Hello.")]),
    input(2, "Hi again."),
    compacted,
    instructions,
    pinned,
    responded([text("Hello again.")]),
  ]);

  expect(covered(events, 4).map(({ seq }) => seq)).toEqual([1, 2, 3, 4, 6, 7, 8]);
});
