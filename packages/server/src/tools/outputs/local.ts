import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, FileSystem, Layer, Path, type PlatformError, Random, Sink, Stream } from "effect";

import { dataDirectory } from "#database/database.ts";
import { OutputError, type OutputKey, OutputStore } from "./outputs.ts";

const toOutputError = (error: PlatformError.PlatformError) =>
  new OutputError({
    reason: error.reason._tag === "NotFound" ? "NotFound" : "Other",
    message: error.message,
  });

// Encoded so that an ID such as "../x" stays a single name inside its conversation's folder. With
// no dots left in it, it can't be mistaken for a partial file either.
const fileName = (callId: string) => encodeURIComponent(callId).replaceAll(".", "%2E");

/** A folder on this machine, with one folder in it for each conversation. */
export const local = Effect.fn("outputs.local")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(directory);

  yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });

  const resolve = ({ conversationId, callId }: OutputKey) =>
    path.join(root, String(conversationId), fileName(callId));

  const write = <E>(key: OutputKey, contents: Stream.Stream<Uint8Array, E>) =>
    Effect.gen(function* () {
      const target = resolve(key);
      const partial = `${target}.${yield* Random.nextIntBetween(0, 1e9)}.partial`;

      yield* fs
        .makeDirectory(path.dirname(target), { recursive: true })
        .pipe(Effect.mapError(toOutputError));
      yield* Stream.run(contents, fs.sink(partial).pipe(Sink.mapError(toOutputError))).pipe(
        Effect.andThen(fs.rename(partial, target).pipe(Effect.mapError(toOutputError))),
        Effect.onError(() => Effect.ignore(fs.remove(partial, { force: true }))),
      );
    });

  const read = (key: OutputKey) => fs.stream(resolve(key)).pipe(Stream.mapError(toOutputError));

  return OutputStore.of({ write, read });
});

export const layer = (directory: string) => Layer.effect(OutputStore, local(directory));

/** In `outputs` under the data directory. */
export const Outputs = Effect.gen(function* () {
  const path = yield* Path.Path;

  return layer(path.join(yield* dataDirectory, "outputs"));
}).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
