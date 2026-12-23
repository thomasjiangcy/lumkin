import { Effect, Layer, Option, Stream } from "effect";

import { Member } from "#member/member.ts";
import { samePlace } from "./kept.ts";
import { Places } from "./places.ts";
import { FileStore } from "./store.ts";

export const layer = Layer.effect(
  FileStore,
  Effect.gen(function* () {
    const { kept, storeFor } = yield* Places;
    const { id } = yield* Member;

    const stores = Effect.gen(function* () {
      const now = yield* kept;

      return {
        store: yield* storeFor(now.place, id),
        old: now.step === "kept" ? null : yield* storeFor(now.old, id),
      };
    });

    return FileStore.of({
      put: Effect.fn("files.put")(function* (contents) {
        const { place } = yield* kept;
        const store = yield* storeFor(place, id);
        const stored = yield* store.put(contents);
        const now = yield* kept;

        if (!samePlace(now.place, place)) {
          yield* Effect.flatMap(storeFor(now.place, id), ({ put }) => put(store.get(stored.hash)));
        }
        return stored;
      }),
      get: (hash, part) =>
        Effect.map(stores, ({ store, old }) =>
          old === null
            ? store.get(hash, part)
            : Stream.catchIf(
                store.get(hash, part),
                ({ reason }) => reason === "NotFound",
                () => old.get(hash, part),
              ),
        ).pipe(Stream.unwrap),
      has: (hash) =>
        Effect.gen(function* () {
          const { store, old } = yield* stores;
          const size = yield* store.has(hash);

          return Option.isNone(size) && old !== null ? yield* old.has(hash) : size;
        }),
      remove: (hash) =>
        Effect.gen(function* () {
          const { store, old } = yield* stores;

          yield* store.remove(hash);
          yield* old?.remove(hash) ?? Effect.void;
        }),
    });
  }),
);
