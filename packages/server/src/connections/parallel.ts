import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

const secretName = "parallel";
const freeName = "parallel.free";

const Free = Schema.fromJsonString(Schema.Struct({ ranOut: Schema.Boolean }));

export type Free = typeof Free.Type;

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;

  const saveFree = (free: Free) =>
    Schema.encodeEffect(Free)(free).pipe(
      Effect.flatMap((value) => secrets.set(freeName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
    );

  return Parallel.of({
    connect: (key) => secrets.set(secretName, key).pipe(Effect.withSpan("parallel.connect")),
    key: secrets.get(secretName),
    free: secrets.get(freeName).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (value) => Effect.asSome(Schema.decodeEffect(Free)(Redacted.value(value))),
        }),
      ),
      Effect.catchTag("SchemaError", Effect.die),
    ),
    saveFree: (free) => saveFree(free).pipe(Effect.withSpan("parallel.saveFree")),
  });
});

export class Parallel extends Context.Service<
  Parallel,
  {
    readonly connect: (key: Redacted.Redacted<string>) => Effect.Effect<void, SecretError>;
    readonly key: Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
    readonly free: Effect.Effect<Option.Option<Free>, SecretError>;
    readonly saveFree: (free: Free) => Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/Parallel") {
  static readonly layerNoDeps = Layer.effect(Parallel, make);

  static readonly layer = Parallel.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
