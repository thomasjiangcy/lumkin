import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { turnFinished } from "@lumkin/api/events.ts";
import { claimThread, claimLasts, releaseClaim } from "#thread/claims.ts";
import {
  appendEvent,
  ClaimLost,
  type NewEvent,
  readEvents,
  readHistory,
  readUnsummarised,
} from "#thread/events.ts";
import { buildPrompt, inPrompt } from "#thread/prompt.ts";
import { forkOf, startThreadOn } from "#thread/threads.ts";
import { deleteMessage, waitingInputs } from "#thread/queue.ts";
import { toListeners } from "#updates.ts";
import { addInput, takeInputs } from "./queueing.ts";
import { main, NewDatabase, owner, side } from "./new-database.ts";

const responded = {
  type: "model-responded",
  data: {
    api: "test",
    provider: "test",
    model: "test",
    content: [{ type: "text", text: "hello", providerData: { id: "1" } }],
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    stopReason: "stop",
  },
} as const;

const claim = (threadId: string) =>
  Effect.gen(function* () {
    yield* addInput({ threadId, data: { authorId: owner, content: [] } });

    return Option.getOrThrow(yield* claimThread());
  });

it.live("reads a thread's events in the order they were added", () =>
  Effect.gen(function* () {
    const one = yield* claim(main);
    const two = yield* claim(side);

    const first = yield* appendEvent(one, responded);
    yield* appendEvent(two, responded);
    const second = yield* appendEvent(one, { type: turnFinished, data: { reason: "done" } });

    expect(yield* readEvents(main)).toEqual([first, second]);
    expect(first.data).toEqual(responded.data);
    expect(second.data).toEqual({ reason: "done" });
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("never changes or deletes an event", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const event = yield* appendEvent(yield* claim(main), responded);

    yield* Effect.flip(sql`update events set type = 'changed'`);
    yield* Effect.flip(sql`delete from events`);
    yield* Effect.flip(
      sql`insert or replace into events values (${event.seq}, ${event.id}, ${main}, 'replaced', '""', 0)`,
    );

    expect(yield* readEvents(main)).toEqual([event]);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("refuses events from a worker that has lost its claim", () =>
  Effect.gen(function* () {
    const lost = yield* claim(main);
    const refused = Effect.gen(function* () {
      const error = yield* Effect.flip(appendEvent(lost, responded));

      expect(error).toEqual(new ClaimLost({ threadId: main }));
      expect(yield* Effect.flip(takeInputs(lost))).toEqual(error);
      expect(yield* readEvents(main)).toEqual([]);
      expect(yield* waitingInputs(main)).toHaveLength(1);
    });

    yield* TestClock.adjust(claimLasts);
    const second = Option.getOrThrow(yield* claimThread());
    yield* refused;

    yield* releaseClaim(second);
    yield* refused;

    const third = Option.getOrThrow(yield* claimThread());
    yield* refused;

    const event = yield* appendEvent(third, responded);
    expect(yield* readEvents(main)).toEqual([event]);
  }).pipe(Effect.provide([NewDatabase, toListeners, TestClock.layer()])),
);

it.live("tells a thread on a message main's events up to the end of its turn, then its own", () =>
  Effect.gen(function* () {
    const inMain = yield* claim(main);
    const earlier = yield* appendEvent(inMain, responded);
    const summary = yield* appendEvent(inMain, {
      type: "compacted",
      data: {
        upTo: earlier.seq,
        summary: "The owner is going to Kyoto.",
        provider: "test",
        model: "test",
        usage: responded.data.usage,
      },
    });
    const reply = yield* appendEvent(inMain, responded);
    const finished = yield* appendEvent(inMain, { type: turnFinished, data: { reason: "done" } });
    const thread = yield* startThreadOn(reply.id);
    const own = yield* appendEvent(yield* claim(thread), responded);
    yield* appendEvent(inMain, responded);

    const history = yield* readHistory(thread);

    expect(history).toEqual([earlier, summary, reply, finished, own]);
    expect(inPrompt(history).summary).toBe("The owner is going to Kyoto.");
    expect(yield* readEvents(thread)).toEqual([own]);
    expect(yield* readHistory(main)).toEqual(yield* readEvents(main));
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("asks the model the same from only what the summary leaves out, side threads too", () =>
  Effect.gen(function* () {
    yield* addInput({ threadId: main, data: { authorId: owner, content: [] } });
    const claims = new Map([[main, Option.getOrThrow(yield* claimThread())]]);
    const add = Effect.fnUntraced(function* (threadId: string, event: NewEvent) {
      return yield* appendEvent(claims.get(threadId) ?? (yield* claim(threadId)), event);
    });
    let said = 0;
    const turn = Effect.fnUntraced(function* (threadId: string) {
      const n = ++said;
      yield* add(threadId, {
        type: "input",
        data: {
          queueId: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
          authorId: owner,
          receivedAt: n * 60_000,
          content: [{ type: "text", text: `Question ${n}` }],
        },
      });
      const reply = yield* add(threadId, {
        ...responded,
        data: { ...responded.data, content: [{ type: "text", text: `Answer ${n}` }] },
      });
      yield* add(threadId, { type: turnFinished, data: { reason: "done" } });

      return reply;
    });
    const told = (threadId: string, timeZone?: string) =>
      add(threadId, {
        type: "instructions",
        data: {
          sections: [{ name: "Lumkin", text: `Told ${++said}.` }],
          tools: {},
          ...(timeZone === undefined ? {} : { timeZone }),
        },
      });
    const summarise = (threadId: string, upTo: number) =>
      add(threadId, {
        type: "compacted",
        data: {
          upTo,
          summary: `Summary ${++said}`,
          provider: "test",
          model: "test",
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        },
      });
    const same = Effect.fnUntraced(function* (threadId: string, left: number) {
      const all = yield* readHistory(threadId);
      const some = yield* readUnsummarised(threadId);
      const fork = yield* forkOf(threadId);

      expect(buildPrompt(some, { fork })).toEqual(buildPrompt(all, { fork }));
      expect(all.length - some.length).toBe(left);
    });

    yield* told(main, "Asia/Tokyo");
    yield* turn(main);
    yield* same(main, 0);
    const first = yield* turn(main);
    yield* told(main);
    yield* turn(main);
    yield* summarise(main, first.seq);
    yield* told(main, "Europe/Paris");
    yield* same(main, 5);

    const parent = yield* turn(main);
    const forked = yield* startThreadOn(parent.id);
    yield* addInput({ threadId: forked, data: { authorId: owner, content: [] } });
    claims.set(forked, Option.getOrThrow(yield* claimThread()));
    yield* turn(forked);
    yield* same(forked, 5);

    const later = yield* turn(forked);
    yield* turn(forked);
    yield* summarise(forked, later.seq);
    yield* told(forked);
    yield* same(forked, 17);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);

it.live("never reads a message that's deleted while it waits, or what a reply quotes from it", () =>
  Effect.gen(function* () {
    const held = yield* claim(main);
    const says = (text: string, more: object = {}) =>
      addInput({
        threadId: main,
        data: { authorId: owner, content: [{ type: "text", text }], ...more },
      });
    const { id: queueId } = yield* says("The gift is a kayak");
    yield* says("The gift is a canoe", { corrects: queueId });
    yield* says("Is it?", { repliedTo: { queueId, text: "The gift is a kayak" } });
    yield* deleteMessage(main, queueId);
    yield* takeInputs(held);

    const events = JSON.stringify(yield* readHistory(main));
    expect(events).toContain("Is it?");
    expect(events).not.toMatch(/kayak|canoe/);
  }).pipe(Effect.provide([NewDatabase, toListeners])),
);
