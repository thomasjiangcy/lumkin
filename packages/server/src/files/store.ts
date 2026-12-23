import { Context, Data, type Effect, type Stream } from "effect";

export class FileError extends Data.TaggedError("FileError")<{
  readonly reason: "NotFound" | "Other";
  readonly message: string;
}> {}

export type Stored = {
  readonly hash: string;
  readonly size: number;
};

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
    readonly hasRoomFor: (size: number) => Effect.Effect<boolean>;
  }
>()("lumkin/FileStore") {}
