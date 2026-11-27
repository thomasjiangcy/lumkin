import { Context, Data, type Effect, type Stream } from "effect";

export class FileError extends Data.TaggedError("FileError")<{
  readonly reason: "NotFound" | "Other";
  readonly message: string;
}> {}

/** Contents as kept: under the SHA-256 of their bytes, in hex. */
export type Stored = {
  readonly hash: string;
  readonly size: number;
};

/**
 * Keeps the contents of uploaded files, once each, under their hash. A folder on this machine, or
 * object storage. Only bytes: what a file is called and its media type are kept apart.
 */
export class FileStore extends Context.Service<
  FileStore,
  {
    /** Keeps the contents only once all of them have arrived, so a failure keeps nothing. */
    readonly put: <E>(
      contents: Stream.Stream<Uint8Array, E>,
    ) => Effect.Effect<Stored, FileError | E>;
    readonly get: (hash: string) => Stream.Stream<Uint8Array, FileError>;
  }
>()("lumkin/FileStore") {}
