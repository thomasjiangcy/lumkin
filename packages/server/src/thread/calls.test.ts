import { expect, it } from "@effect/vitest";

import { Effect } from "effect";

import { currentTime } from "#tools/current-time.ts";
import { makeTool, noArguments } from "#tools/tool.ts";
import { callsToRun } from "./calls.ts";
import type { Event, NewEvent } from "./events.ts";

const log = (events: ReadonlyArray<NewEvent>): Array<Event> =>
  events.map((event, index) => ({ ...event, id: index + 1, threadId: 1, createdAt: 0 }));

const input = (text: string): NewEvent => ({
  type: "input",
  data: { queueId: 1, authorId: 1, receivedAt: 0, content: [{ type: "text", text }] },
});

it("drops the rest of a batch once a new input arrives", () => {
  const batch = log([
    input("What time is it?"),
    {
      type: "model-responded",
      data: {
        api: "test",
        provider: "test",
        model: "test",
        content: [{ type: "toolCall", id: "call_1", name: "current_time", arguments: {} }],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        stopReason: "toolUse",
      },
    },
  ]);

  expect(callsToRun(batch, [currentTime])).toMatchObject([{ id: "call_1" }]);
  expect(callsToRun([...batch, ...log([input("Never mind.")])], [currentTime])).toEqual([]);
});

it("skips a call with an unknown outcome, and runs the rest only if all can run in parallel", () => {
  const send = (execution: "sequential" | "parallel") =>
    makeTool({
      name: "send",
      description: "Sends a message.",
      parameters: noArguments,
      replay: "unsafe",
      execution,
      run: () => Effect.succeed([]),
    });
  // The server stopped while the first call was running.
  const events = log([
    input("Send a message, then tell me the time."),
    {
      type: "model-responded",
      data: {
        api: "test",
        provider: "test",
        model: "test",
        content: [
          { type: "toolCall", id: "call_1", name: "send", arguments: {} },
          { type: "toolCall", id: "call_2", name: "current_time", arguments: {} },
        ],
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        stopReason: "toolUse",
      },
    },
    { type: "tool-started", data: { toolCallId: "call_1", name: "send", arguments: {} } },
  ]);

  expect(callsToRun(events, [send("parallel"), currentTime])).toMatchObject([{ id: "call_2" }]);
  // One call that can't run in parallel makes the whole batch run in order.
  expect(callsToRun(events, [send("sequential"), currentTime])).toEqual([]);
});
