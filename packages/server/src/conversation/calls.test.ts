import { expect, it } from "@effect/vitest";

import { currentTime } from "#tools/time.ts";
import { callsToRun } from "./calls.ts";
import type { Event, NewEvent } from "./events.ts";

const log = (events: ReadonlyArray<NewEvent>): Array<Event> =>
  events.map((event, index) => ({ ...event, id: index + 1, conversationId: 1, createdAt: 0 }));

const input = (text: string): NewEvent => ({
  type: "input",
  data: { inboxId: 1, receivedAt: 0, content: [{ type: "text", text }] },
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
