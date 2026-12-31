import { Clock, Context, Data, Effect, Option, Schema, Stream } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { maxUploadBytes, Upload } from "@lumkin/api";
import type { Dimensions } from "@lumkin/api/content.ts";
import { FileStore } from "./store.ts";

export const MaxUploadBytes = Context.Reference<number>("lumkin/MaxUploadBytes", {
  defaultValue: () => maxUploadBytes,
});

export class UploadTooLarge extends Data.TaggedError("UploadTooLarge")<{
  readonly maxBytes: number;
}> {}

export class FileNotFound extends Data.TaggedError("FileNotFound")<{
  readonly hash: string;
}> {}

export type FileReference = {
  readonly type: "file";
  readonly hash: string;
  readonly name?: string;
  readonly dimensions?: typeof Dimensions.Type;
  readonly seconds?: number;
  readonly recorded?: true;
};

export const findFile = Effect.fnUntraced(function* (hash: string) {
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

export const upTo = <E, TooLarge>(
  maxBytes: number,
  contents: Stream.Stream<Uint8Array, E>,
  tooLarge: () => TooLarge,
) =>
  Stream.suspend(() => {
    let size = 0;

    return Stream.mapEffect(contents, (chunk) => {
      size += chunk.length;

      return size > maxBytes ? Effect.fail(tooLarge()) : Effect.succeed(chunk);
    });
  });

export const limited = <E>(contents: Stream.Stream<Uint8Array, E>) =>
  Stream.unwrap(
    Effect.map(MaxUploadBytes, (maxBytes) =>
      upTo(maxBytes, contents, () => new UploadTooLarge({ maxBytes })),
    ),
  );

export const upload = Effect.fn("files.upload")(function* <E>(
  contents: Stream.Stream<Uint8Array, E>,
  mediaType: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* FileStore;
  const { hash, size } = yield* store.put(limited(contents));
  const createdAt = yield* Clock.currentTimeMillis;

  yield* sql`
    insert into files ${sql.insert({ hash, media_type: mediaType, size, created_at: createdAt })}
    on conflict (hash) do nothing
  `;

  return Option.getOrThrow(yield* findFile(hash));
});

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
