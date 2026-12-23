import { Context, Data, type Effect, type Option, type Stream } from "effect";

export class FileError extends Data.TaggedError("FileError")<{
  readonly reason: "NotFound" | "NoRoom" | "Unavailable" | "Other";
  readonly message: string;
}> {}

export type Stored = {
  readonly hash: string;
  readonly size: number;
};

export const isHash = (hash: string) => /^[0-9a-f]{64}$/.test(hash);

export type Part = {
  readonly offset: number;
  readonly bytesToRead: number;
};

export class FileStore extends Context.Service<
  FileStore,
  {
    readonly put: <E>(
      contents: Stream.Stream<Uint8Array, E>,
    ) => Effect.Effect<Stored, FileError | E>;
    readonly get: (hash: string, part?: Part) => Stream.Stream<Uint8Array, FileError>;
    readonly has: (hash: string) => Effect.Effect<Option.Option<number>, FileError>;
    readonly remove: (hash: string) => Effect.Effect<void, FileError>;
  }
>()("lumkin/FileStore") {}
