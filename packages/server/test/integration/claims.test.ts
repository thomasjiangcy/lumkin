import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { claimConversation, claimLasts, releaseClaim } from "../../src/conversation/claims.ts";
import { appendEvent, turnFinished } from "../../src/conversation/events.ts";
import { addInput, takeInputs } from "../../src/conversation/inbox.ts";
import { Database } from "../../src/database/database.ts";

const NewDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return Database.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const claimed = Effect.map(
  claimConversation(),
  Option.match({ onNone: () => undefined, onSome: ({ conversationId }) => conversationId }),
);

it.live("claims a conversation with something to do", () =>
  Effect.gen(function* () {
    expect(yield* claimed).toBeUndefined();

    yield* addInput({ conversationId: 1, data: "waiting" });
    const waiting = Option.getOrThrow(yield* claimConversation());
    expect(waiting.conversationId).toBe(1);
    yield* releaseClaim(waiting);

    yield* takeInputs(1);
    const unfinished = Option.getOrThrow(yield* claimConversation());
    expect(unfinished.conversationId).toBe(1);
    yield* releaseClaim(unfinished);

    yield* appendEvent({ conversationId: 1, type: turnFinished, data: null });
    expect(yield* claimed).toBeUndefined();

    yield* addInput({ conversationId: 1, data: "the next turn" });
    expect(yield* claimed).toBe(1);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("lets only one worker claim a conversation, without blocking others", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: null });
    yield* addInput({ conversationId: 2, data: null });

    const all = yield* Effect.all([claimed, claimed, claimed, claimed], {
      concurrency: "unbounded",
    });

    expect(new Set(all)).toEqual(new Set([1, 2, undefined]));
    expect(all.filter((id) => id !== undefined)).toHaveLength(2);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("claims the conversation that was active longest ago", () =>
  Effect.gen(function* () {
    for (const conversationId of [1, 2, 3]) {
      yield* addInput({ conversationId, data: null });
      yield* takeInputs(conversationId);
    }
    yield* appendEvent({ conversationId: 1, type: "test", data: "active again" });

    expect([yield* claimed, yield* claimed, yield* claimed]).toEqual([2, 3, 1]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("lets another worker claim a conversation once the claim expires", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: null });
    const first = Option.getOrThrow(yield* claimConversation());

    yield* TestClock.adjust(claimLasts);
    const second = Option.getOrThrow(yield* claimConversation());
    expect(second.id).toBeGreaterThan(first.id);

    yield* releaseClaim(first);
    expect(yield* claimed).toBeUndefined();

    yield* releaseClaim(second);
    expect(yield* claimed).toBe(1);
  }).pipe(Effect.provide([NewDatabase, TestClock.layer()])),
);
