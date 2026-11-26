import { Clock, Context, Data, Effect, Option, Schema, Stream } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { FileStore } from "./store.ts";

/** Larger uploads are refused. Tests set their own. */
export const MaxUploadBytes = Context.Reference<number>("lumkin/MaxUploadBytes", {
  defaultValue: () => 1024 ** 3,
});

export class UploadTooLarge extends Data.TaggedError("UploadTooLarge")<{
  readonly maxBytes: number;
}> {}

export class FileNotFound extends Data.TaggedError("FileNotFound")<{
  readonly hash: string;
}> {}

export const Upload = Schema.Struct({
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
});

/** A message's file, before the server has filled in what it knows about it. */
export type FileReference = {
  readonly type: "file";
  readonly hash: string;
  readonly name?: string;
};

const findFile = Effect.fnUntraced(function* (hash: string) {
  const sql = yield* SqlClient.SqlClient;
  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Upload,
    execute: (hash) => sql`
      select hash, media_type as mediaType, size from files where hash = ${hash}
    `,
  });

  return yield* find(hash);
});

// Fails the stream as soon as it goes past the limit, without reading the rest.
const limited = <E>(contents: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
  Stream.suspend(() => {
    let size = 0;

    return Stream.mapEffect(contents, (chunk) => {
      size += chunk.length;

      return size > maxBytes
        ? Effect.fail(new UploadTooLarge({ maxBytes }))
        : Effect.succeed(chunk);
    });
  });

/**
 * Keeps the contents, and what they are. Contents uploaded before keep the media type they were
 * first uploaded with.
 */
export const upload = Effect.fn("files.upload")(function* <E>(
  contents: Stream.Stream<Uint8Array, E>,
  mediaType: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* FileStore;
  const { hash, size } = yield* store.put(limited(contents, yield* MaxUploadBytes));
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into files ${sql.insert({ hash, media_type: mediaType, size, created_at: createdAt })}
    on conflict (hash) do nothing
  `;

  return Option.getOrThrow(yield* findFile(hash));
});

/** The message's content, with each file's media type and size filled in. */
export const fillInFiles = Effect.fn("files.fillIn")(function* (
  parts: ReadonlyArray<{ readonly type: "text"; readonly text: string } | FileReference>,
) {
  return yield* Effect.forEach(parts, (part) =>
    Effect.gen(function* () {
      if (part.type === "text") {
        return part;
      }

      const found = yield* findFile(part.hash);

      if (Option.isNone(found)) {
        return yield* new FileNotFound({ hash: part.hash });
      }

      return { ...part, mediaType: found.value.mediaType, size: found.value.size };
    }),
  );
});
