import { Context, Data, Effect, Stream } from "effect";

export class OutputError extends Data.TaggedError("OutputError")<{
  readonly reason: "NotFound" | "Other";
  readonly message: string;
}> {}

/** One tool call's output. Call IDs come from the provider, so they can be any text. */
export type OutputKey = {
  readonly conversationId: number;
  readonly callId: string;
};

/**
 * Keeps tool results too long to send to the model whole, so that it can read them a piece at a
 * time. A folder on this machine, or object storage. Outputs of one conversation are apart from
 * those of another.
 */
export class OutputStore extends Context.Service<
  OutputStore,
  {
    /** Keeps the output only once all of `contents` has arrived, so a failure keeps nothing. */
    readonly write: <E>(
      key: OutputKey,
      contents: Stream.Stream<Uint8Array, E>,
    ) => Effect.Effect<void, OutputError | E>;
    readonly read: (key: OutputKey) => Stream.Stream<Uint8Array, OutputError>;
  }
>()("lumkin/OutputStore") {}

/** The output as text. */
export const readText = (key: OutputKey) =>
  Effect.gen(function* () {
    const store = yield* OutputStore;

    return Stream.decodeText(store.read(key));
  }).pipe(Stream.unwrap);
