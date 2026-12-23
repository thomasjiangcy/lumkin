import { createHash } from "node:crypto";

import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Stream } from "effect";

import { FileStore, type Part } from "#files/store.ts";

const encode = (text: string) => new TextEncoder().encode(text);

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const readText = (hash: string) =>
  Effect.gen(function* () {
    const store = yield* FileStore;
    const chunks = yield* Stream.runCollect(Stream.decodeText(store.get(hash)));

    return chunks.join("");
  });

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

    it.live("keeps a file of many pieces, and reads back only the part that's asked for", () =>
      Effect.gen(function* () {
        const store = yield* FileStore;
        const pieces = Array.from({ length: 21 }, (_, index) =>
          new Uint8Array(1024 ** 2 - 7).fill(index),
        );
        const whole = Buffer.concat(pieces);
        const stored = yield* store.put(Stream.fromIterable(pieces));
        const read = (part?: Part) =>
          Effect.map(Stream.runCollect(store.get(stored.hash, part)), (chunks) =>
            Buffer.concat(chunks),
          );
        const middle = { offset: 9_000_000, bytesToRead: 1_500_000 };

        expect(stored).toEqual({
          hash: createHash("sha256").update(whole).digest("hex"),
          size: whole.length,
        });
        expect(whole.equals(yield* read())).toBe(true);
        expect(
          whole
            .subarray(middle.offset, middle.offset + middle.bytesToRead)
            .equals(yield* read(middle)),
        ).toBe(true);
      }).pipe(Effect.provide(make)),
    );

    it.live("knows how large a file it has is, until it's removed", () =>
      Effect.gen(function* () {
        const store = yield* FileStore;
        const { hash } = yield* store.put(Stream.make(encode("notes")));
        const other = yield* store.put(Stream.make(encode("kept")));

        expect(yield* store.has(hash)).toEqual(Option.some(5));
        yield* store.remove(hash);
        yield* store.remove(hash);
        yield* store.remove("../files");

        expect(yield* store.has(hash)).toEqual(Option.none());
        expect(yield* store.has("../files")).toEqual(Option.none());
        expect(yield* Effect.flip(Stream.runDrain(store.get(hash)))).toMatchObject({
          reason: "NotFound",
        });
        expect(yield* readText(other.hash)).toBe("kept");
      }).pipe(Effect.provide(make)),
    );
  });
