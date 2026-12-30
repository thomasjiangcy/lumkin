import { Effect } from "effect";

import {
  type Bucket,
  type BucketRefused,
  bucketRequests,
  type BucketUnreachable,
} from "#files/s3.ts";

export const folderInBucket = "lumkin-backup";

const isNotFound = (error: BucketRefused | BucketUnreachable) =>
  error._tag === "BucketRefused" && error.status === 404 && error.code !== "NoSuchBucket";

export const hasBackup = Effect.fn("backups.hasBackup")(function* (bucket: Bucket) {
  const { send } = yield* bucketRequests(bucket);

  return yield* send("GET", `${folderInBucket}/config`).pipe(
    Effect.as(true),
    Effect.catchIf(isNotFound, () => Effect.succeed(false)),
  );
});
