import { Context, Data, Effect, Stream } from "effect";

export class OutputError extends Data.TaggedError("OutputError")<{
  readonly reason: "NotFound" | "Other";
  readonly message: string;
}> {}

export type OutputKey = {
  readonly threadId: string;
  readonly callId: string;
};

export class OutputStore extends Context.Service<
  OutputStore,
  {
    readonly write: <E>(
      key: OutputKey,
      contents: Stream.Stream<Uint8Array, E>,
    ) => Effect.Effect<void, OutputError | E>;
    readonly read: (key: OutputKey) => Stream.Stream<Uint8Array, OutputError>;
  }
>()("lumkin/OutputStore") {}

export const readText = (key: OutputKey) =>
  Effect.gen(function* () {
    const store = yield* OutputStore;

    return Stream.decodeText(store.read(key));
  }).pipe(Stream.unwrap);
