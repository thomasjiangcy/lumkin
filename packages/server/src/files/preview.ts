import { Effect, Option, Stream } from "effect";

import type { StoredFile } from "@lumkin/api/content.ts";
import { FileError } from "#environment/environment.ts";
import { firstLook } from "#video/watching.ts";
import { FileStore } from "./store.ts";

export const previewOf = Effect.fn("files.previewOf")(function* ({
  hash,
  size,
  mediaType,
}: Omit<typeof StoredFile.Type, "type">) {
  if (!mediaType.startsWith("video/")) {
    return Option.none<Uint8Array>();
  }
  const store = yield* FileStore;
  const read = (offset: number, bytesToRead: number) =>
    Stream.runCollect(store.get(hash, { offset, bytesToRead })).pipe(
      Effect.map((chunks) => Buffer.concat(chunks)),
      Effect.mapError(({ message }) => new FileError({ reason: "Other", path: hash, message })),
    );

  return yield* firstLook({ size, read }).pipe(
    Effect.map(Option.fromUndefinedOr),
    Effect.orElseSucceed(() => Option.none<Uint8Array>()),
  );
});
