import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Stream } from "effect";

import { FileStore } from "#files/store.ts";
import * as LocalFiles from "#files/local.ts";
import { fileStoreSuite } from "./suite.ts";

const Local = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return LocalFiles.layerAt(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeServices.layer));

fileStoreSuite("local files", Local);

it.live("puts each file in a folder named after its hash's start, and leaves no partial file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    const { hash } = yield* Effect.gen(function* () {
      const store = yield* FileStore;
      yield* Effect.ignore(store.put(Stream.fail("lost")));

      return yield* store.put(Stream.make(new TextEncoder().encode("hello")));
    }).pipe(Effect.provide(LocalFiles.layerAt(directory)));

    expect((yield* fs.readDirectory(directory, { recursive: true })).toSorted()).toEqual([
      hash.slice(0, 2),
      `${hash.slice(0, 2)}/${hash}`,
    ]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
