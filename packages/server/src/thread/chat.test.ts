import { describe, expect, it } from "vitest";

import type { Event, NewEvent } from "./events.ts";
import { linesIn, nextStretch } from "./chat.ts";

const thread = "00000000-0000-4000-8000-000000000001";
const parent = "00000000-0000-4000-8000-000000000002";
const person = "00000000-0000-4000-8000-000000000003";
const minutes = 60_000;

const at = (seq: number, minute: number, event: NewEvent, threadId = thread): Event => ({
  ...event,
  id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
  seq,
  threadId,
  createdAt: minute * minutes,
});

const says = (minute: number, text: string, more: object = {}): NewEvent => ({
  type: "input",
  data: {
    queueId: person,
    authorId: person,
    receivedAt: minute * minutes,
    content: [{ type: "text", text }],
    ...more,
  },
});

const replies = (text: string, stopReason: "stop" | "error" = "stop"): NewEvent => ({
  type: "model-responded",
  data: {
    api: "test",
    provider: "test",
    model: "test",
    content: [
      { type: "thinking", thinking: "Hm." },
      { type: "text", text },
    ],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    stopReason,
  },
});

const starts = (toolCallId: string, name: string): NewEvent => ({
  type: "tool-started",
  data: { toolCallId, name, arguments: {} },
});

const finishes = (toolCallId: string, isError = false): NewEvent => ({
  type: "tool-finished",
  data: { toolCallId, content: [{ type: "text", text: "Secret result." }], isError },
});

const ends: NewEvent = { type: "turn-finished", data: { reason: "done" } };

describe("the lines of a chat", () => {
  it("says who wrote what, and which tools worked before each reply", () => {
    const lines = linesIn(
      [
        at(1, 0, says(0, "Dentist on Friday at 3.")),
        at(2, 0, replies("Let me add that.")),
        at(3, 0, starts("a", "calendar__create_event")),
        at(4, 0, finishes("a")),
        at(5, 0, starts("b", "web__search")),
        at(6, 0, finishes("b", true)),
        at(7, 0, replies("", "error")),
        at(8, 0, replies("Got it.")),
        at(9, 0, ends),
        at(10, 1, says(1, "Thanks!", { authorName: "Mei", forwardedFrom: "Leo" })),
        at(11, 0, says(0, "Dentist on Friday at 4.", { corrects: "1" })),
      ],
      "Daniel",
    );

    expect(lines.map(({ threadId: _threadId, at: _at, ...line }) => line)).toEqual([
      { id: 1, from: "Daniel", text: "Dentist on Friday at 3." },
      { id: 2, from: "Lumkin", text: "Let me add that.", tools_used: [] },
      { id: 8, from: "Lumkin", text: "Got it.", tools_used: ["calendar__create_event"] },
      { id: 10, from: "Mei", forwarded_from: "Leo", text: "Thanks!" },
      {
        id: 11,
        from: "Daniel",
        text: "[edited an earlier message to] Dentist on Friday at 4.",
      },
    ]);
  });

  it("keeps the tools of a turn that ended without words", () => {
    const events = [at(1, 0, starts("a", "notes__save")), at(2, 0, finishes("a")), at(3, 0, ends)];

    expect(linesIn(events, "Daniel")).toMatchObject([{ text: "", tools_used: ["notes__save"] }]);
  });

  it("names files, gives what was said in a recording, and cuts what's very long", () => {
    const file = { type: "file", hash: "a", mediaType: "image/png", size: 1 } as const;
    const content = [
      { type: "text", text: "Look." },
      { ...file, name: "cat.png" },
      { ...file, mediaType: "audio/ogg", transcript: { text: "Mei is home." } },
    ];
    const lines = linesIn(
      [at(1, 0, says(0, "", { content })), at(2, 0, says(0, "x".repeat(2001)))],
      "Daniel",
    );

    expect(lines[0]?.text).toBe("Look.\n\nMei is home.\n[file: cat.png]");
    expect(lines[1]?.text).toBe(`${"x".repeat(2000)}…`);
  });

  it("leaves out what an automation asked", () => {
    expect(linesIn([at(1, 0, says(0, "Go.", { automationId: person }))], "Daniel")).toEqual([]);
  });
});

describe("the next stretch of a chat", () => {
  const stretch = (events: ReadonlyArray<Event>, upTo = 0) => {
    const next = nextStretch(events, "Daniel", thread, upTo);

    return next && { before: next.before.map(({ id }) => id), upTo: next.upTo };
  };

  it("ends where people went quiet, however long a reply took", () => {
    const events = [
      at(1, 0, says(0, "One.")),
      at(2, 20, replies("Done.")),
      at(3, 22, says(22, "Two.")),
      at(4, 30, says(30, "Three.")),
    ];

    expect(stretch(events)).toEqual({ before: [], upTo: 3 });
    expect(stretch(events, 3)).toEqual({ before: [1, 2, 3], upTo: 4 });
    expect(stretch(events, 4)).toBeUndefined();
  });

  it("takes 30 messages from people at a time", () => {
    const events = Array.from({ length: 40 }, (_, index) => at(index + 1, 0, says(0, "Hi.")));

    expect(stretch(events)).toEqual({ before: [], upTo: 30 });
    expect(stretch(events, 30)).toEqual({ before: [25, 26, 27, 28, 29, 30], upTo: 40 });
  });

  it("takes long messages a few at a time, and reads them whole", () => {
    const long = "x".repeat(3900);
    const events = [
      at(1, 0, says(0, long)),
      at(2, 0, says(0, long)),
      at(3, 0, replies(long)),
      at(4, 0, says(0, long)),
      at(5, 0, says(0, "x".repeat(20_001))),
      at(6, 0, says(0, "Bye.")),
    ];
    const lengths = (upTo: number) => {
      const next = nextStretch(events, "Daniel", thread, upTo);
      const lengthsOf = (lines: ReadonlyArray<{ readonly text: string }> = []) =>
        lines.map(({ text }) => text.length);

      return { before: lengthsOf(next?.before), messages: lengthsOf(next?.messages) };
    };

    expect(lengths(0)).toEqual({ before: [], messages: [3900, 3900, 2001] });
    expect(lengths(3)).toEqual({ before: [2001, 2001, 2001], messages: [3900] });
    expect(lengths(4)).toEqual({ before: [2001, 2001, 2001, 2001], messages: [20_001] });
    expect(lengths(5).messages).toEqual([4]);
  });

  it("only takes what's new from the thread itself, not the one it came from", () => {
    const events = [at(1, 0, says(0, "One."), parent), at(2, 0, says(0, "Two."))];

    expect(stretch(events)).toEqual({ before: [1], upTo: 2 });
    expect(stretch(events.slice(0, 1))).toBeUndefined();
  });
});
