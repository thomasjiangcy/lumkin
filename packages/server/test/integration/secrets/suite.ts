import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Redacted } from "effect";

import { SecretStore } from "#secrets/store.ts";

const valueOf = (name: string) =>
  Effect.gen(function* () {
    const store = yield* SecretStore;

    return Option.map(yield* store.get(name), Redacted.value);
  });

/** What every secret store must do. Each test gets a new store from `make`. */
export const secretStoreSuite = (name: string, make: Layer.Layer<SecretStore, unknown>) =>
  describe(name, () => {
    it.live("gives back what was set, and nothing for a name never set", () =>
      Effect.gen(function* () {
        const store = yield* SecretStore;
        yield* store.set("gateway-key", Redacted.make("sk-first"));

        expect(yield* valueOf("gateway-key")).toEqual(Option.some("sk-first"));
        expect(yield* valueOf("search-key")).toEqual(Option.none());
      }).pipe(Effect.provide(make)),
    );

    it.live("replaces a value, and forgets a removed one", () =>
      Effect.gen(function* () {
        const store = yield* SecretStore;
        yield* store.set("gateway-key", Redacted.make("sk-first"));
        yield* store.set("gateway-key", Redacted.make("sk-second ✓"));
        yield* store.set("search-key", Redacted.make(""));

        expect(yield* valueOf("gateway-key")).toEqual(Option.some("sk-second ✓"));
        expect(yield* valueOf("search-key")).toEqual(Option.some(""));

        yield* store.remove("search-key");
        yield* store.remove("never-set");

        expect(yield* valueOf("search-key")).toEqual(Option.none());
      }).pipe(Effect.provide(make)),
    );

    it.live("names what is set, without values", () =>
      Effect.gen(function* () {
        const store = yield* SecretStore;
        expect(yield* store.names).toEqual([]);

        yield* store.set("search-key", Redacted.make("one"));
        yield* store.set("gateway-key", Redacted.make("two"));

        expect(yield* store.names).toEqual(["gateway-key", "search-key"]);
      }).pipe(Effect.provide(make)),
    );
  });
