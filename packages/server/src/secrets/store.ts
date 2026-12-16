import { Context, Data, type Effect, type Option, type Redacted } from "effect";

export class SecretError extends Data.TaggedError("SecretError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class SecretStore extends Context.Service<
  SecretStore,
  {
    readonly get: (
      name: string,
    ) => Effect.Effect<Option.Option<Redacted.Redacted<string>>, SecretError>;
    readonly set: (
      name: string,
      value: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SecretError>;
    readonly remove: (name: string) => Effect.Effect<void, SecretError>;
    readonly names: Effect.Effect<ReadonlyArray<string>, SecretError>;
  }
>()("lumkin/SecretStore") {}
