import { randomUUID } from "node:crypto";

import { Data, Duration, Effect, Stream } from "effect";

import type { BucketAccess } from "@lumkin/api/connections/file-store.ts";
import {
  type Bucket,
  type BucketRefused,
  bucketRequests,
  type BucketUnreachable,
  s3,
} from "./s3.ts";

type Why = "address" | "bucket" | "region" | "key" | "other";

export class CannotUse extends Data.TaggedError("CannotUse")<{ readonly why: Why }> {}

const firstAnswerWithin = Duration.seconds(20);
const piece = new Uint8Array(1024 ** 2);
const pieces = 9;
const anyRegion = "auto";
const regionName = /^[a-z0-9-]+$/i;
const bucketName = /^[a-z0-9][a-z0-9._-]{1,62}$/i;

export const cannotUse = (error: BucketRefused | BucketUnreachable) =>
  new CannotUse({
    why:
      error._tag === "BucketUnreachable"
        ? "address"
        : error.code === "NoSuchBucket"
          ? "bucket"
          : error.code === "AuthorizationHeaderMalformed"
            ? "region"
            : error.status === 401 || error.status === 403
              ? "key"
              : "other",
  });

const writesOnce = Effect.fnUntraced(function* (bucket: Bucket) {
  const { send } = yield* bucketRequests(bucket);
  const name = `check/${randomUUID()}`;

  yield* send("PUT", name, { body: piece.subarray(0, 1) });
  yield* send("DELETE", name);

  return bucket;
});

const writes = (bucket: Bucket) =>
  writesOnce(bucket).pipe(
    Effect.catchTag("BucketRefused", (error) =>
      bucket.region === anyRegion && regionName.test(error.region)
        ? writesOnce({ ...bucket, region: error.region })
        : Effect.fail(error),
    ),
    Effect.timeoutOrElse({
      duration: firstAnswerWithin,
      orElse: () => Effect.fail(new CannotUse({ why: "address" })),
    }),
    Effect.mapError((error) => (error._tag === "CannotUse" ? error : cannotUse(error))),
  );

const keepsLargeFiles = Effect.fnUntraced(
  function* (bucket: Bucket) {
    const store = yield* s3(bucket, "check");
    const { hash, size } = yield* store.put(
      Stream.range(1, pieces).pipe(
        Stream.rechunk(1),
        Stream.map((index) => piece.slice().fill(index)),
      ),
    );
    const part = yield* Stream.runCollect(
      store.get(hash, { offset: size - piece.length - 1, bytesToRead: 2 }),
    );

    yield* store.remove(hash);
    if (Buffer.concat(part).join() !== `${pieces - 1},${pieces}`) {
      return yield* new CannotUse({ why: "other" });
    }
  },
  Effect.catchTag("FileError", () => Effect.fail(new CannotUse({ why: "other" }))),
);

const originOf = (address: string) =>
  Effect.try({
    try: () => new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`),
    catch: () => new CannotUse({ why: "address" }),
  });

export const tryBucket = Effect.fn("files.tryBucket")(function* ({
  address,
  name,
  region,
  keyId,
  key,
}: typeof BucketAccess.Type) {
  const { origin, protocol, host } = yield* originOf(address.trim());

  if (!bucketName.test(name.trim())) {
    return yield* new CannotUse({ why: "bucket" });
  }
  const at = (url: string): Bucket => ({
    url,
    name: name.trim(),
    region: region.trim() || anyRegion,
    keyId: keyId.trim(),
    key,
  });
  const inHost = `${protocol}//${name.trim()}.${host}`;
  const bucket = yield* writes(at(`${origin}/${name.trim()}`)).pipe(
    Effect.catch((error) =>
      URL.canParse(inHost) ? Effect.mapError(writes(at(inHost)), () => error) : Effect.fail(error),
    ),
  );

  yield* keepsLargeFiles(bucket);
  return bucket;
});
