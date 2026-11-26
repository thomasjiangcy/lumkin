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

const claimed = Effect.map(
  claimConversation(),
  Option.match({ onNone: () => undefined, onSome: ({ conversationId }) => conversationId }),
);

it.live("claims a conversation with something to do", () =>
  Effect.gen(function* () {
    expect(yield* claimed).toBeUndefined();

    yield* addInput({ conversationId: 1, data: { content: [{ type: "text", text: "waiting" }] } });
    const waiting = Option.getOrThrow(yield* claimConversation());
    expect(waiting.conversationId).toBe(1);
    yield* takeInputs(waiting);
    yield* releaseClaim(waiting);

    const unfinished = Option.getOrThrow(yield* claimConversation());
    expect(unfinished.conversationId).toBe(1);
    yield* appendEvent(unfinished, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(unfinished);

    expect(yield* claimed).toBeUndefined();

    yield* addInput({
      conversationId: 1,
      data: { content: [{ type: "text", text: "the next turn" }] },
    });
    expect(yield* claimed).toBe(1);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("lets only one worker claim a conversation, without blocking others", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: { content: [] } });
    yield* addInput({ conversationId: 2, data: { content: [] } });

    const all = yield* Effect.all([claimed, claimed, claimed, claimed], {
      concurrency: "unbounded",
    });

    expect(new Set(all)).toEqual(new Set([1, 2, undefined]));
    expect(all.filter((id) => id !== undefined)).toHaveLength(2);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("claims the conversation that was active longest ago", () =>
  Effect.gen(function* () {
    const claims = yield* Effect.forEach([1, 2, 3], (conversationId) =>
      Effect.gen(function* () {
        yield* addInput({ conversationId, data: { content: [] } });
        const claim = Option.getOrThrow(yield* claimConversation());
        yield* takeInputs(claim);

        return claim;
      }),
    );
    for (const claim of claims) {
      if (claim.conversationId === 1) {
        yield* appendEvent(claim, responded);
      }
      yield* releaseClaim(claim);
    }

    expect([yield* claimed, yield* claimed, yield* claimed]).toEqual([2, 3, 1]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("lets another worker claim a conversation once the claim expires", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: { content: [] } });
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
