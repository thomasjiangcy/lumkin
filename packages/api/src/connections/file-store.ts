import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const FilePlace = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("server") }),
  Schema.Struct({ kind: Schema.Literal("bucket"), name: Schema.String, host: Schema.String }),
]);

export const FileStoreStatus = Schema.TaggedUnion({
  Kept: { place: FilePlace },
  Moving: {
    place: FilePlace,
    old: FilePlace,
    moved: Schema.Finite,
    total: Schema.Finite,
    stopped: Schema.NullOr(Schema.Literals(["no-room", "unavailable"])),
  },
  Moved: {
    place: FilePlace,
    old: FilePlace,
    files: Schema.Int,
    size: Schema.Finite,
    lost: Schema.Int,
  },
  Deleting: { place: FilePlace, old: FilePlace },
});

export const BucketAccess = Schema.Struct({
  address: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  region: Schema.String,
  keyId: Schema.NonEmptyString,
  key: Schema.Redacted(Schema.NonEmptyString),
  evenIfBroad: Schema.optionalKey(Schema.Boolean),
});

export class BucketUnusable extends Schema.TaggedError<BucketUnusable>()(
  "BucketUnusable",
  {
    why: Schema.Literals([
      "address",
      "bucket",
      "region",
      "key",
      "other",
      "public",
      "broad-key",
      "has-files",
      "has-backup",
    ]),
  },
  { httpApiStatus: 422 },
) {}

const refused = [HttpApiError.ForbiddenNoContent, HttpApiError.ConflictNoContent] as const;

export const FileStoreGroup = HttpApiGroup.make("fileStore")
  .add(
    HttpApiEndpoint.get("status", "/connections/files", {
      success: FileStoreStatus,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("useBucket", "/connections/files/bucket", {
      payload: BucketAccess,
      success: FileStoreStatus,
      error: [...refused, BucketUnusable],
    }),
  )
  .add(
    HttpApiEndpoint.post("useServer", "/connections/files/server", {
      success: FileStoreStatus,
      error: refused,
    }),
  )
  .add(
    HttpApiEndpoint.delete("deleteOld", "/connections/files/old", {
      success: FileStoreStatus,
      error: refused,
    }),
  )
  .middleware(SignedIn);
