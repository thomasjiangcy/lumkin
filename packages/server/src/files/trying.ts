import { randomUUID } from "node:crypto";

import { Data, Duration, Effect, Stream } from "effect";
import { HttpClient } from "effect/http";

import type { BucketAccess } from "@lumkin/api/connections/file-store.ts";
import {
  type Bucket,
  type BucketRefused,
  bucketRequests,
  type BucketUnreachable,
  s3,
} from "./s3.ts";

type Why = "address" | "bucket" | "region" | "key" | "other" | "public" | "broad-key";

export class CannotUse extends Data.TaggedError("CannotUse")<{ readonly why: Why }> {}

const firstAnswerWithin = Duration.seconds(20);
const extraAnswerWithin = Duration.seconds(5);
const othersTried = 3;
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

const refuseIfPublic = Effect.fnUntraced(function* (bucket: Bucket) {
  const { send } = yield* bucketRequests(bucket);
  const client = yield* HttpClient.HttpClient;
  const name = `check/${randomUUID()}`;
  const withoutKey = (path: string) =>
    client.get(`${bucket.url}/${path}`).pipe(
      Effect.flatMap(({ text }) => text),
      Effect.timeout(extraAnswerWithin),
      Effect.orElseSucceed(() => ""),
    );

  yield* Effect.mapError(send("PUT", name, { body: new TextEncoder().encode(name) }), cannotUse);
  const [file, list] = yield* Effect.all(
    [withoutKey(name), withoutKey("?list-type=2&max-keys=1")],
    { concurrency: "unbounded" },
  ).pipe(Effect.ensuring(Effect.ignore(send("DELETE", name))));

  if (file === name || list.includes("<ListBucketResult")) {
    return yield* new CannotUse({ why: "public" });
  }
});

const opensOthers = Effect.fnUntraced(function* (bucket: Bucket, service: string) {
  const { send } = yield* bucketRequests({ ...bucket, url: service });
  const { xml } = yield* send("GET", "");
  const others = [...xml.matchAll(/<Bucket>.*?<Name>([^<]*)<\/Name>/gs)]
    .flatMap(([, name = ""]) => (name === bucket.name || !bucketName.test(name) ? [] : [name]))
    .slice(0, othersTried);
  const opened = yield* Effect.forEach(
    others,
    (name) =>
      send("HEAD", name).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
    { concurrency: "unbounded" },
  );

  return opened.includes(true);
});

const refuseIfBroad = Effect.fnUntraced(function* (bucket: Bucket, service: string) {
  const broad = yield* opensOthers(bucket, service).pipe(
    Effect.timeout(extraAnswerWithin),
    Effect.orElseSucceed(() => false),
  );

  if (broad) {
    return yield* new CannotUse({ why: "broad-key" });
  }
});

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
  evenIfBroad = false,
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

  yield* refuseIfPublic(bucket);
  yield* keepsLargeFiles(bucket);
  if (!evenIfBroad) {
    yield* refuseIfBroad(bucket, origin);
  }
  return bucket;
});
