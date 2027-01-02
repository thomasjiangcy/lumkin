import { Router } from "@effect/ui";
import { Case } from "@effect/ui/testing";
import { Effect, Layer, Option, Stream } from "effect";
import { FetchHttpClient } from "effect/http";

import type { ThreadEvent as ThreadEventSchema } from "@lumkin/api/events.ts";
import type { Nook } from "@lumkin/api/nooks.ts";
import { ReadEarlier } from "#queries/earlier-events.ts";
import { ReadMessage } from "#queries/read-message.ts";
import { ReadNooks } from "#queries/read-nooks.ts";
import { ReadThread } from "#queries/read-thread.ts";
import { LetGo, MarkRead } from "#thread/components/thread-view.ts";
import { uuid } from "#workbench/uuid.ts";
import { PageRoute, ThreadPage } from "./thread-page.ts";

type ThreadEvent = typeof ThreadEventSchema.Type;

const minute = 60_000;
const now = Date.UTC(2026, 10, 30, 23, 15);
const at = (minutes: number) => now - minutes * minute;
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const input = (id: number, threadId: number, text: string, time: number): ThreadEvent => ({
  id: uuid(id),
  seq: id,
  threadId: uuid(threadId),
  type: "input",
  data: {
    queueId: uuid(id),
    authorId: uuid(1),
    receivedAt: time,
    content: [{ type: "text", text }],
  },
  createdAt: time,
});
const replied = (id: number, threadId: number, text: string, time: number): ThreadEvent => ({
  id: uuid(id),
  seq: id,
  threadId: uuid(threadId),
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
const finished = (id: number, threadId: number, time: number): ThreadEvent => ({
  id: uuid(id),
  seq: id,
  threadId: uuid(threadId),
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

const message = (id: number) => main.find(({ seq }) => seq === id) ?? null;

interface ReadOf {
  readonly parent: ThreadEvent | null;
  readonly earlier: number | null;
  readonly readUpTo: number | null;
  readonly events: ReadonlyArray<ThreadEvent>;
}
const reads: Record<string, ReadOf> & { readonly main: ReadOf } = {
  main: { parent: null, earlier: null, readUpTo: null, events: main },
  [uuid(2)]: { parent: message(4), earlier: null, readUpTo: 12, events: flights },
  [uuid(3)]: { parent: message(5), earlier: null, readUpTo: 13, events: ryokans },
  [uuid(4)]: { parent: message(2), earlier: null, readUpTo: 14, events: plan },
};
const threads = [
  {
    id: uuid(4),
    parentEventId: uuid(2),
    replies: 2,
    latest: "Then early mornings, before the crowds",
    working: false,
    unread: true,
    asking: false,
  },
  {
    id: uuid(2),
    parentEventId: uuid(4),
    replies: 3,
    latest: "Booked ANA 15 on the 12th, seat 12A.",
    working: false,
    unread: false,
    asking: false,
  },
  {
    id: uuid(3),
    parentEventId: uuid(5),
    replies: 1,
    latest: "somewhere quiet, by the canal if possible",
    working: true,
    unread: false,
    asking: false,
  },
];

export const layer = (
  url: string,
  read: (thread: string) => void = () => undefined,
  nooks: ReadonlyArray<typeof Nook.Type> = [],
) =>
  Layer.mergeAll(
    MarkRead.toLayer(Effect.succeed(({ thread }) => Effect.sync(() => read(thread)))),
    ReadThread.toLayer(({ thread }) =>
      Stream.make({
        ...(reads[thread] ?? reads.main),
        waiting: [],
        asks: [],
        held: [],
        threads: thread === "main" ? threads : [],
        connections: [
          {
            kind: "model" as const,
            provider: "chatgpt_plan" as const,
            refused: false,
          },
        ],
        showSteps: true,
        appearance: { name: null, colours: null, worn: null },
        connected: true,
        browser: null,
        newSignIns: [],
        release: null,
        updatedTo: null,
      }),
    ),
    LetGo.toLayer(() => Effect.void),
    ReadEarlier.toLayer(() => Effect.succeed({ events: [], earlier: null, held: [] })),
    ReadNooks.toLayer(() => Stream.concat(Stream.make(nooks), Stream.never)),
    ReadMessage.toLayer(({ eventId }) =>
      Effect.fromNullishOr(main.find(({ id }) => id === eventId)).pipe(
        Effect.mapError(() => ({ _tag: "Missing" as const })),
      ),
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
    origin: "https://lumkin.example",
  },
  layer: layer(url),
});

export const ThreadPageCases = Case.make(ThreadPage, {
  main: opened("/"),
  open: opened(`/?thread=${uuid(2)}`),
  replying: opened(`/?thread=${uuid(3)}`),
  "new-replies": opened(`/?thread=${uuid(4)}`),
  start: opened(`/?on=${uuid(6)}`),
  "with-nooks": {
    ...opened("/"),
    layer: layer("/", undefined, [
      { id: uuid(20), name: "Plants", about: "", scene: "watering", sharedBy: null, changedAt: 0 },
    ]),
  },
});
