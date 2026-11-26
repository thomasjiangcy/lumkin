import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Stream } from "effect";

import { type OutputKey, OutputStore } from "#tools/outputs/outputs.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const readText = (key: OutputKey) =>
  Effect.gen(function* () {
    const store = yield* OutputStore;
    const chunks = yield* Stream.runCollect(Stream.decodeText(store.read(key)));

    return chunks.join("");
  });

/** What every output store must do. Each test gets a new store from `make`. */
export const outputStoreSuite = (name: string, make: Layer.Layer<OutputStore, unknown>) =>
  describe(name, () => {
    it.live("reads back what it kept", () =>
      Effect.gen(function* () {
        const store = yield* OutputStore;
        const key = { conversationId: 1, callId: "call_1" };

        yield* store.write(key, Stream.make(encode("first\n"), encode("second\n")));

        expect(yield* readText(key)).toBe("first\nsecond\n");
      }).pipe(Effect.provide(make)),
    );

    it.live("reports an output it doesn't have", () =>
      Effect.gen(function* () {
        const store = yield* OutputStore;
        const missing = yield* Effect.flip(
          Stream.runDrain(store.read({ conversationId: 1, callId: "call_1" })),
        );

        expect(missing).toMatchObject({ reason: "NotFound" });
      }).pipe(Effect.provide(make)),
    );

    it.live("keeps each conversation's outputs apart, whatever the call IDs", () =>
      Effect.gen(function* () {
        const store = yield* OutputStore;
        const ids = ["call_1", "../2/call_1", "a/b", ".", "..", "%2E"];

        for (const callId of ids) {
          yield* store.write({ conversationId: 1, callId }, Stream.make(encode(callId)));
        }

        for (const callId of ids) {
          expect(yield* readText({ conversationId: 1, callId })).toBe(callId);
        }
        const other = yield* Effect.flip(
          Stream.runDrain(store.read({ conversationId: 2, callId: "call_1" })),
        );
        expect(other).toMatchObject({ reason: "NotFound" });
      }).pipe(Effect.provide(make)),
    );

    it.live("keeps nothing when the output fails partway", () =>
      Effect.gen(function* () {
        const store = yield* OutputStore;
        const key = { conversationId: 1, callId: "call_1" };
        const failed = yield* Effect.flip(
          store.write(key, Stream.concat(Stream.make(encode("first\n")), Stream.fail("lost"))),
        );

        expect(failed).toBe("lost");
        expect(yield* Effect.flip(Stream.runDrain(store.read(key)))).toMatchObject({
          reason: "NotFound",
        });
      }).pipe(Effect.provide(make)),
    );
  });
