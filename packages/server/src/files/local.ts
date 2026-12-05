import { createHash } from "node:crypto";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, FileSystem, Layer, Path, type PlatformError, Random, Sink, Stream } from "effect";

import { dataDirectory } from "#database/database.ts";
import { FileError, FileStore } from "./store.ts";

const toFileError = (error: PlatformError.PlatformError) =>
  new FileError({
    reason: error.reason._tag === "NotFound" ? "NotFound" : "Other",
    message: error.message,
  });

const isHash = (hash: string) => /^[0-9a-f]{64}$/.test(hash);

/**
 * A folder on this machine. Each file is at `ab/abcd…`, after the first two characters of its
 * hash, so that no one folder holds every file.
 */
export const local = Effect.fn("files.local")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(directory);

  yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });

  const resolve = (hash: string) => path.join(root, hash.slice(0, 2), hash);

  const put = <E>(contents: Stream.Stream<Uint8Array, E>) =>
    Effect.gen(function* () {
      // Its hash isn't known until the end, so it is written in the root, then moved.
      const partial = path.join(root, `${yield* Random.nextIntBetween(0, 1e9)}.partial`);
      const hash = createHash("sha256");
      let size = 0;
      const hashed = Stream.tap(contents, (chunk) =>
        Effect.sync(() => {
          hash.update(chunk);
          size += chunk.length;
        }),
      );

      return yield* Effect.gen(function* () {
        yield* Stream.run(hashed, fs.sink(partial).pipe(Sink.mapError(toFileError)));
        const stored = { hash: hash.digest("hex"), size };
        const target = resolve(stored.hash);

        yield* fs
          .makeDirectory(path.dirname(target), { recursive: true })
          .pipe(Effect.mapError(toFileError));
        // The same contents may be there already, which this replaces with the same bytes.
        yield* fs.rename(partial, target).pipe(Effect.mapError(toFileError));

        return stored;
      }).pipe(Effect.onError(() => Effect.ignore(fs.remove(partial, { force: true }))));
    });

  const get = (hash: string) =>
    isHash(hash)
      ? fs.stream(resolve(hash)).pipe(Stream.mapError(toFileError))
      : Stream.fail(new FileError({ reason: "NotFound", message: `No file ${hash}` }));

  return FileStore.of({ put, get });
});

export const layerAt = (directory: string) => Layer.effect(FileStore, local(directory));

/** In `files` under the data directory. */
export const layer = Effect.gen(function* () {
  const path = yield* Path.Path;

  return layerAt(path.join(yield* dataDirectory, "files"));
}).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
