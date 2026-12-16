import { Router } from "@effect/ui";
import { Case } from "@effect/ui/testing";
import { Effect, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";

import type { PlainEvent as PlainEventSchema } from "@lumkin/api/events.ts";
import { ReadThread } from "#queries/read-thread.ts";
import { MarkRead } from "#thread/components/thread-view.ts";
import { PageRoute, ThreadPage } from "./thread-page.ts";

type PlainEvent = typeof PlainEventSchema.Type;

// 8:15 on Tuesday 1 December 2026, in Tokyo.
const minute = 60_000;
const now = Date.UTC(2026, 10, 30, 23, 15);
const at = (minutes: number) => now - minutes * minute;
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const input = (id: number, threadId: number, text: string, time: number): PlainEvent => ({
  id,
  threadId,
  type: "input",
  data: { queueId: id, authorId: 1, receivedAt: time, content: [{ type: "text", text }] },
  createdAt: time,
});
const replied = (id: number, threadId: number, text: string, time: number): PlainEvent => ({
  id,
  threadId,
  type: "model-responded",
  data: {
    api: "a",
    provider: "p",
    model: "m",
    content: [{ type: "text", text }],
    usage,
    stopReason: "stop",
  },
  createdAt: time,
});
const finished = (id: number, threadId: number, time: number): PlainEvent => ({
  id,
  threadId,
  type: "turn-finished",
  data: { reason: "done" },
  createdAt: time,
});

const main = [
  input(1, 1, "We're going to Kyoto on the 12th for three nights. Can you help plan it?", at(13)),
  replied(
    2,
    1,
    "You're free from Saturday 12 to Tuesday 15 December. Where would you like to start: getting there, where to stay, or what to do?",
    at(13),
  ),
  finished(3, 1, at(13)),
  input(4, 1, "find me flights for the 12th", at(2)),
  input(5, 1, "also look at ryokans near Gion", at(2)),
  replied(6, 1, "I'll look into both in their own threads.", at(2)),
  finished(7, 1, at(2)),
];
const flights = [
  replied(
    8,
    2,
    "Two nonstops from Haneda to Itami fit your morning: ANA 15 at 9:00, or JAL 107 at 10:00. Shall I book the 9:00?",
    at(1),
  ),
  finished(9, 2, at(1)),
  input(10, 2, "the 9:00 one, window seat please", at(0)),
  replied(11, 2, "Booked ANA 15 on the 12th, seat 12A. The confirmation is in your email.", at(0)),
  finished(12, 2, at(0)),
];
const ryokans = [input(13, 3, "somewhere quiet, by the canal if possible", at(0))];
const plan = [
  input(14, 4, "what to do, mostly. we like gardens and quiet places", at(12)),
  replied(
    15,
    4,
    "Then early mornings, before the crowds: Ōhara and Sanzen-in on Sunday, and the Philosopher's Path on Monday.",
    at(11),
  ),
  finished(16, 4, at(11)),
];

const reads = {
  main: { parentEventId: null, readUpTo: null, events: main },
  2: { parentEventId: 4, readUpTo: 12, events: flights },
  3: { parentEventId: 5, readUpTo: 13, events: ryokans },
  // Read up to the owner's message, so Lumkin's answer is new.
  4: { parentEventId: 2, readUpTo: 14, events: plan },
};
const threads = [
  {
    id: 4,
    parentEventId: 2,
    replies: 2,
    latest: "Then early mornings, before the crowds",
    working: false,
    unread: true,
    asking: false,
  },
  {
    id: 2,
    parentEventId: 4,
    replies: 3,
    latest: "Booked ANA 15 on the 12th, seat 12A.",
    working: false,
    unread: false,
    asking: false,
  },
  {
    id: 3,
    parentEventId: 5,
    replies: 1,
    latest: "somewhere quiet, by the canal if possible",
    working: true,
    unread: false,
    asking: false,
  },
];

const layer = (url: string) =>
  Layer.mergeAll(
    MarkRead.toLayer(Effect.succeed(() => Effect.void)),
    ReadThread.toLayer(({ thread }) =>
      Stream.make({
        ...(thread === "main"
          ? reads.main
          : thread === 2 || thread === 4
            ? reads[thread]
            : reads[3]),
        waiting: [],
        asks: [],
        threads: thread === "main" ? threads : [],
        connections: { model: { connected: true }, search: { connected: false } },
        settings: {
          "ui.show_steps": true,
          "model.provider": "" as const,
          "model.name": "",
          "model.reasoning_effort": "" as const,
        },
        connected: true,
      }),
    ),
    Router.memory({ routes: PageRoute, url }),
    FetchHttpClient.layer,
  );

const opened = (url: string) => ({
  props: {
    route: Option.getOrThrow(PageRoute.parse(url)),
    now,
    timeZone: "Asia/Tokyo",
    enterSends: true,
  },
  layer: layer(url),
});

// Each is at /__workbench/ThreadPage/<key> while `pnpm workbench` runs. Narrower than 61rem, an open
// thread is a drawer.
export const ThreadPageCases = Case.make(ThreadPage, {
  main: opened("/"),
  open: opened("/?thread=2"),
  replying: opened("/?thread=3"),
  // Lumkin answered since it was last read: a dot on its line, and "New" above the answer.
  "new-replies": opened("/?thread=4"),
  // A reply of Lumkin's with no thread, opened to start one.
  start: opened("/?on=6"),
});
