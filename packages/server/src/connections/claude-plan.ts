import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import type { ClaudePlanConnection } from "@lumkin/api/connections/claude-plan.ts";
import { defaultAnthropicModel } from "#model/model.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

export const providerName = "Claude plan";

const secretName = "claude-plan";

const Kept = Schema.fromJsonString(Schema.Struct({ model: Schema.String }));

export const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;

  const connect = (connection: typeof ClaudePlanConnection.Type) =>
    Schema.encodeEffect(Kept)({ model: connection.model ?? defaultAnthropicModel }).pipe(
      Effect.flatMap((value) => secrets.set(secretName, Redacted.make(value))),
      Effect.catchTag("SchemaError", Effect.die),
      Effect.withSpan("claudePlan.connect"),
    );

  const connection = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) =>
          Effect.map(Schema.decodeEffect(Kept)(Redacted.value(value)), Option.some),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  return ClaudePlan.of({ connect, connection, forget: secrets.remove(secretName) });
});

export class ClaudePlan extends Context.Service<
  ClaudePlan,
  {
    readonly connect: (
      connection: typeof ClaudePlanConnection.Type,
    ) => Effect.Effect<void, SecretError>;
    readonly connection: Effect.Effect<Option.Option<{ readonly model: string }>, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/ClaudePlan") {
  static readonly layerNoDeps = Layer.effect(ClaudePlan, make);

  static readonly layer = ClaudePlan.layerNoDeps.pipe(Layer.provide(LocalSecrets.layer));
}
