import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Stream } from "effect";

import { FileStore } from "#files/store.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const readText = (hash: string) =>
  Effect.gen(function* () {
    const store = yield* FileStore;
    const chunks = yield* Stream.runCollect(Stream.decodeText(store.get(hash)));

    return chunks.join("");
  });

/** What every file store must do. Each test gets a new store from `make`. */
export const fileStoreSuite = (name: string, make: Layer.Layer<FileStore, unknown>) =>
  describe(name, () => {
    it.live("keeps contents under their hash", () =>
      Effect.gen(function* () {
        const store = yield* FileStore;
        const stored = yield* store.put(Stream.make(encode("first\n"), encode("second\n")));

        expect(stored).toEqual({ hash: sha256("first\nsecond\n"), size: 13 });
        expect(yield* readText(stored.hash)).toBe("first\nsecond\n");
      }).pipe(Effect.provide(make)),
    );

    it.live("keeps the same contents once, and empty contents too", () =>
      Effect.gen(function* () {
        const store = yield* FileStore;
        const first = yield* store.put(Stream.make(encode("same")));
        const second = yield* store.put(Stream.make(encode("sa"), encode("me")));
        const empty = yield* store.put(Stream.empty);

        expect(second).toEqual(first);
        expect(yield* readText(first.hash)).toBe("same");
        expect(empty).toEqual({ hash: sha256(""), size: 0 });
        expect(yield* readText(empty.hash)).toBe("");
      }).pipe(Effect.provide(make)),
    );

    it.live("reports a hash it doesn't have, or that isn't a hash", () =>
      Effect.gen(function* () {
        const store = yield* FileStore;

        for (const hash of [sha256("missing"), "../files", sha256("x").toUpperCase(), ""]) {
          expect(yield* Effect.flip(Stream.runDrain(store.get(hash)))).toMatchObject({
            reason: "NotFound",
          });
        }
      }).pipe(Effect.provide(make)),
    );

    it.live("keeps nothing when the contents fail partway", () =>
      Effect.gen(function* () {
        const store = yield* FileStore;
        const failed = yield* Effect.flip(
          store.put(Stream.concat(Stream.make(encode("first\n")), Stream.fail("lost"))),
        );

        expect(failed).toBe("lost");
        expect(yield* Effect.flip(Stream.runDrain(store.get(sha256("first\n"))))).toMatchObject({
          reason: "NotFound",
        });
      }).pipe(Effect.provide(make)),
    );
  });
