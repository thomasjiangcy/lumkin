import { createHash } from "node:crypto";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import {
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  type PlatformError,
  Random,
  Sink,
  Stream,
} from "effect";

import { DiskFull, whileRoomIn } from "#disk.ts";
import { Member } from "#member/member.ts";
import { FileError, FileStore, isHash, type Part } from "./store.ts";

const toFileError = (error: PlatformError.PlatformError) =>
  new FileError({
    reason: error.reason._tag === "NotFound" ? "NotFound" : "Other",
    message: error.message,
  });

const noRoom = new FileError({ reason: "NoRoom", message: "The disk is full." });

export const local = Effect.fn("files.local")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(directory);

  yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });

  const resolve = (hash: string) => path.join(root, hash.slice(0, 2), hash);

  const put = <E>(contents: Stream.Stream<Uint8Array, E>) =>
    Effect.gen(function* () {
      const partial = path.join(root, `${yield* Random.nextIntBetween(0, 1e9)}.partial`);
      const hash = createHash("sha256");
      let size = 0;
      const hashed = Stream.tap(whileRoomIn(root, contents), (chunk) =>
        Effect.sync(() => {
          hash.update(chunk);
          size += chunk.length;
        }),
      );

      return yield* Effect.gen(function* () {
        yield* Stream.run(hashed, fs.sink(partial).pipe(Sink.mapError(toFileError))).pipe(
          Effect.catchIf(
            (error) => error instanceof DiskFull,
            () => Effect.fail(noRoom),
          ),
        );
        const stored = { hash: hash.digest("hex"), size };
        const target = resolve(stored.hash);

        yield* fs
          .makeDirectory(path.dirname(target), { recursive: true })
          .pipe(Effect.mapError(toFileError));
        yield* fs.rename(partial, target).pipe(Effect.mapError(toFileError));

        return stored;
      }).pipe(Effect.onError(() => Effect.ignore(fs.remove(partial, { force: true }))));
    });

  const get = (hash: string, part?: Part) =>
    isHash(hash)
      ? fs.stream(resolve(hash), part).pipe(Stream.mapError(toFileError))
      : Stream.fail(new FileError({ reason: "NotFound", message: `No file ${hash}` }));

  const has = (hash: string) =>
    isHash(hash)
      ? fs.stat(resolve(hash)).pipe(
          Effect.map(({ size }) => Option.some(Number(size))),
          Effect.catchIf(
            (error) => error.reason._tag === "NotFound",
            () => Effect.succeedNone,
          ),
          Effect.mapError(toFileError),
        )
      : Effect.succeedNone;

  const remove = (hash: string) =>
    isHash(hash)
      ? fs.remove(resolve(hash), { force: true }).pipe(Effect.mapError(toFileError))
      : Effect.void;

  return FileStore.of({
    put,
    get,
    has,
    remove,
  });
});

export const layerAt = (directory: string) => Layer.effect(FileStore, local(directory));

export const layer = Effect.gen(function* () {
  const path = yield* Path.Path;

  return layerAt(path.join((yield* Member).folder, "files"));
}).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
