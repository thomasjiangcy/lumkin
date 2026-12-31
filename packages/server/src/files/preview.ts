import { Effect, Option, Stream } from "effect";

import type { Dimensions, StoredFile } from "@lumkin/api/content.ts";
import { FileError } from "#environment/environment.ts";
import { shrink } from "#pictures/shrinking.ts";
import { firstLook } from "#video/watching.ts";
import { FileStore } from "./store.ts";

export type Preview = typeof Dimensions.Type & { readonly jpeg: Uint8Array };

const longestSide = 100;

export const previewOf = Effect.fn("files.previewOf")(function* ({
  hash,
  size,
  mediaType,
}: Omit<typeof StoredFile.Type, "type">) {
  const store = yield* FileStore;
  const read = (offset: number, bytesToRead: number) =>
    Stream.runCollect(store.get(hash, { offset, bytesToRead })).pipe(
      Effect.map((chunks) => Buffer.concat(chunks)),
      Effect.mapError(({ message }) => new FileError({ reason: "Other", path: hash, message })),
    );
  const preview: Effect.Effect<Preview | undefined, unknown> = mediaType.startsWith("video/")
    ? firstLook({ size, read }, longestSide)
    : mediaType.startsWith("image/")
      ? Effect.flatMap(read(0, size), (picture) => shrink(picture, longestSide))
      : Effect.undefined;

  return yield* preview.pipe(
    Effect.map(Option.fromUndefinedOr),
    Effect.orElseSucceed(() => Option.none<Preview>()),
  );
});
