import { expect, it } from "@effect/vitest";
import { Prompt } from "effect/ai";

import type { Event, NewEvent } from "./events.ts";
import { buildPrompt, stoppedNote, summarised } from "./prompt.ts";

const log = (events: ReadonlyArray<NewEvent>): Array<Event> =>
  events.map((event, index) => ({ ...event, id: index + 1, threadId: 1, createdAt: 0 }));

const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const responded = (
  data: Pick<
    Extract<NewEvent, { type: "model-responded" }>["data"],
    "content" | "stopReason" | "error"
  >,
): NewEvent => ({
  type: "model-responded",
  data: {
    api: "test",
    provider: "test",
    model: "test",
    usage,
    ...data,
  },
});

const text = (text: string) => ({ type: "text", text }) as const;

it("builds the prompt from the log", () => {
  const events = log([
    {
      type: "input",
      data: {
        queueId: 1,
        receivedAt: 0,
        content: [
          text("Find my report."),
          { type: "file", hash: "abc", mediaType: "application/pdf", size: 2048, name: "old.pdf" },
        ],
      },
    },
    responded({
      content: [
        text("Looking."),
        { type: "toolCall", id: "finished", name: "search", arguments: { query: "report" } },
        { type: "toolCall", id: "not-run", name: "open", arguments: {} },
      ],
      stopReason: "toolUse",
    }),
    { type: "tool-started", data: { toolCallId: "finished", name: "search", arguments: {} } },
    {
      type: "tool-finished",
      data: { toolCallId: "finished", content: [text("report.pdf")], isError: false },
    },
    responded({
      content: [],
      stopReason: "error",
      error: { message: "Overloaded", retryable: true },
    }),
    responded({
      content: [
        {
          type: "thinking",
          thinking: "The search found it.",
          providerData: { openai: { itemId: "rs_1", encryptedContent: "sealed" } },
        },
        { ...text("Found report.pdf."), providerData: { openai: { itemId: "msg_1" } } },
      ],
      stopReason: "stop",
    }),
    { type: "turn-finished", data: { reason: "done" } },
    { type: "input", data: { queueId: 2, receivedAt: 0, content: [text("Send it to Sam.")] } },
    responded({
      content: [{ type: "toolCall", id: "unknown", name: "send", arguments: { to: "Sam" } }],
      stopReason: "toolUse",
    }),
    // The log ends here, as it would if the worker stopped while the tool ran.
    { type: "tool-started", data: { toolCallId: "unknown", name: "send", arguments: {} } },
  ]);

  expect(buildPrompt(events, "Be brief.")).toEqual(
    Prompt.make([
      { role: "system", content: "Be brief." },
      {
        role: "user",
        content: [
          text("Find my report."),
          text(`The file "old.pdf" (application/pdf, 2048 bytes) can't be shown yet.`),
        ],
      },
      {
        role: "assistant",
        content: [
          text("Looking."),
          { type: "tool-call", id: "finished", name: "search", params: { query: "report" } },
          { type: "tool-call", id: "not-run", name: "open", params: {} },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "finished",
            name: "search",
            isFailure: false,
            result: "report.pdf",
          },
          {
            type: "tool-result",
            id: "not-run",
            name: "open",
            isFailure: true,
            result: "This tool was not run.",
          },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "reasoning",
            text: "The search found it.",
            options: { openai: { itemId: "rs_1", encryptedContent: "sealed" } },
          },
          { ...text("Found report.pdf."), options: { openai: { itemId: "msg_1" } } },
        ],
      },
      { role: "user", content: [text("Send it to Sam.")] },
      {
        role: "assistant",
        content: [{ type: "tool-call", id: "unknown", name: "send", params: { to: "Sam" } }],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "unknown",
            name: "send",
            isFailure: true,
            result: "This tool was started, but its outcome is unknown.",
          },
        ],
      },
    ]),
  );
});

const input = (queueId: number, said: string): NewEvent => ({
  type: "input",
  data: { queueId, receivedAt: 0, content: [text(said)] },
});

const stopped: NewEvent = { type: "turn-finished", data: { reason: "stopped" } };

it("says where a turn was stopped, after the result of a tool it stopped", () => {
  const events = log([
    input(1, "How big are my photos?"),
    responded({
      content: [{ type: "toolCall", id: "du", name: "shell", arguments: { command: "du" } }],
      stopReason: "toolUse",
    }),
    { type: "tool-started", data: { toolCallId: "du", name: "shell", arguments: {} } },
    {
      type: "tool-finished",
      data: { toolCallId: "du", content: [text("Stopped before it finished.")], isError: true },
    },
    stopped,
    input(2, "Never mind."),
  ]);

  expect(buildPrompt(events, "Be brief.").content.slice(3)).toEqual(
    Prompt.make([
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            id: "du",
            name: "shell",
            isFailure: true,
            result: "Stopped before it finished.",
          },
        ],
      },
      { role: "user", content: [text(stoppedNote), text("Never mind.")] },
    ]).content,
  );
});

it("keeps messages next to each other as one, with a stop between them", () => {
  const events = log([
    input(1, "Plan my week."),
    stopped,
    input(2, "Just Monday."),
    input(3, "Thanks."),
  ]);

  expect(buildPrompt(events, "Be brief.").content.slice(1)).toEqual(
    Prompt.make([
      {
        role: "user",
        content: [text("Plan my week."), text(stoppedNote), text("Just Monday."), text("Thanks.")],
      },
    ]).content,
  );
});

it("starts from the latest summary, and leaves out what it covers", () => {
  const events = log([
    input(1, "Book the train."),
    responded({ content: [text("Booked.")], stopReason: "stop" }),
    { type: "turn-finished", data: { reason: "done" } },
    input(2, "And the hotel."),
    {
      type: "compacted",
      data: { upTo: 3, summary: "Train booked.", provider: "p", model: "m", usage },
    },
    responded({ content: [text("Which nights?")], stopReason: "stop" }),
  ]);

  expect(buildPrompt(events, "Be brief.").content.slice(1)).toEqual(
    Prompt.make([
      { role: "user", content: [text(summarised("Train booked.")), text("And the hotel.")] },
      { role: "assistant", content: [text("Which nights?")] },
    ]).content,
  );
});
