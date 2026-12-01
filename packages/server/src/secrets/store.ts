import { Context, Data, type Effect, type Option, type Redacted } from "effect";

export class SecretError extends Data.TaggedError("SecretError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

/**
 * Keeps secrets, such as API keys, under names Lumkin chooses. Values are only ever `Redacted`, so
 * they stay out of logs and traces. In Lumkin's database, encrypted, or later a password manager.
 */
export class SecretStore extends Context.Service<
  SecretStore,
  {
    readonly get: (
      name: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
    /** Replaces any value it had. */
    readonly set: (
      name: string,
      value: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SecretError>;
    readonly remove: (name: string) => Effect.Effect<void, SecretError>;
    /** Which are set, without their values. */
    readonly names: Effect.Effect<ReadonlyArray<string>, SecretError>;
  }
>()("lumkin/SecretStore") {}
