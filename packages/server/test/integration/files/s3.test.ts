import { execFile } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Stream } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { type Bucket, layerAt } from "#files/s3.ts";
import { FileStore } from "#files/store.ts";
import { startObjectStore } from "./object-store.ts";
import { fileStoreSuite } from "./suite.ts";

const megabyte = 1024 ** 2;
const folder = "people/ana/files";

const filesIn = (bucket: Bucket) =>
  layerAt(bucket, folder).pipe(Layer.provide(FetchHttpClient.layer));

const using = <A, E>(
  bucket: Bucket,
  use: (store: typeof FileStore.Service) => Effect.Effect<A, E>,
) => Effect.flatMap(FileStore, use).pipe(Effect.provide(filesIn(bucket)));

const left = (directory: string) =>
  readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((name) =>
    statSync(join(directory, name)).isFile(),
  );

const film = Stream.range(1, 20).pipe(Stream.map((index) => new Uint8Array(megabyte).fill(index)));

fileStoreSuite(
  "files in a bucket",
  Layer.unwrap(Effect.map(startObjectStore, ({ bucket }) => filesIn(bucket))),
);

it.live("leaves only the file itself in the bucket, however it was sent", () =>
  Effect.gen(function* () {
    const { bucket, folder: kept } = yield* startObjectStore;
    const small = yield* using(bucket, ({ put }) => put(Stream.make(new Uint8Array([1]))));
    const large = yield* using(bucket, ({ put }) => put(film));

    yield* Effect.flip(
      using(bucket, ({ put }) => put(Stream.concat(film, Stream.fail("lost" as const)))),
    );

    expect(left(kept).toSorted()).toEqual(
      [small, large].map(({ hash }) => `${folder}/${hash}`).toSorted(),
    );
  }).pipe(Effect.scoped),
);

it.live("says the bucket can't be used when the key is wrong or the bucket is gone", () =>
  Effect.gen(function* () {
    const { bucket } = yield* startObjectStore;
    const { hash } = yield* using(bucket, ({ put }) => put(Stream.make(new Uint8Array([1]))));
    const wrong = [
      { ...bucket, key: Redacted.make("another") },
      { ...bucket, keyId: "someone" },
      { ...bucket, url: `${bucket.url}-gone`, name: `${bucket.name}-gone` },
    ];

    for (const each of wrong) {
      const failures = yield* using(each, (store) =>
        Effect.all([
          Effect.flip(store.put(Stream.make(new Uint8Array([2])))),
          Effect.flip(Stream.runDrain(store.get(hash))),
          Effect.flip(store.put(film)),
        ]),
      );

      expect(failures.map(({ reason }) => reason)).toEqual([
        "Unavailable",
        "Unavailable",
        "Unavailable",
      ]);
      expect(JSON.stringify(failures)).not.toContain(Redacted.value(each.key));
    }
  }).pipe(Effect.scoped),
);

it.live("says so when the bucket stops answering partway through", () =>
  Effect.gen(function* () {
    const { bucket, stop } = yield* startObjectStore;
    const failed = yield* using(bucket, ({ put }) =>
      Effect.flip(put(film.pipe(Stream.tap((piece) => (piece[0] === 12 ? stop : Effect.void))))),
    );

    expect(failed).toMatchObject({ reason: "Unavailable" });
  }).pipe(Effect.scoped),
);

it.live("saves and reads a large file without holding it in memory", () =>
  Effect.gen(function* () {
    const { bucket } = yield* startObjectStore;
    const script = fileURLToPath(new URL("./save-large-file.ts", import.meta.url));
    const { stdout } = yield* Effect.promise(() =>
      promisify(execFile)(process.execPath, [
        script,
        bucket.url,
        bucket.keyId,
        Redacted.value(bucket.key),
        "600",
      ]),
    );
    const { size, read, grew } = JSON.parse(stdout);

    expect([size, read]).toEqual([600 * megabyte, 600 * megabyte]);
    expect(grew).toBeLessThan(400 * megabyte);
  }).pipe(Effect.scoped),
);
