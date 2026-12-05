import { Context, Effect, Layer, type Option, type Redacted } from "effect";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "parallel";

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;

  return Parallel.of({
    connect: (key) => secrets.set(secretName, key).pipe(Effect.withSpan("parallel.connect")),
    key: secrets.get(secretName),
  });
});

/** Parallel's API, which Lumkin searches the web with, connected with a key. */
export class Parallel extends Context.Service<
  Parallel,
  {
    /** Replaces the key connected before. */
    readonly connect: (key: Redacted.Redacted<string>) => Effect.Effect<void, SecretError>;
    readonly key: Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
  }
>()("lumkin/connections/Parallel") {
  static readonly layerNoDeps = Layer.effect(Parallel, make);

  /** Kept with the other secrets. */
  static readonly layer = Parallel.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
