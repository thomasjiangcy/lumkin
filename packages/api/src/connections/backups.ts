import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { Id } from "../ids.ts";
import { SignedIn } from "../login.ts";
import { BucketAccess, BucketUnusable } from "./file-store.ts";

export const BackupTrouble = Schema.Literals([
  "not-answering",
  "key-refused",
  "bucket-gone",
  "no-room",
  "unreadable",
  "unfinished",
]);

const At = { name: Schema.String, host: Schema.String };

export const BackupsStatus = Schema.Struct({
  on: Schema.NullOr(
    Schema.Struct({
      ...At,
      safeUpTo: Schema.NullOr(Schema.Int),
      trouble: Schema.NullOr(BackupTrouble),
      damaged: Schema.Boolean,
    }),
  ),
  codeToSave: Schema.NullOr(Schema.Struct({ ...At, id: Id, changed: Schema.Boolean })),
});

const refused = [HttpApiError.ForbiddenNoContent, HttpApiError.ConflictNoContent] as const;

export const BackupsGroup = HttpApiGroup.make("backups")
  .add(
    HttpApiEndpoint.get("status", "/connections/backups", {
      success: BackupsStatus,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("connect", "/connections/backups/bucket", {
      payload: BucketAccess,
      success: BackupsStatus,
      error: [HttpApiError.ForbiddenNoContent, BucketUnusable],
    }),
  )
  .add(
    HttpApiEndpoint.post("code", "/connections/backups/code", {
      success: Schema.Struct({ code: Schema.String }),
      error: refused,
    }),
  )
  .add(
    HttpApiEndpoint.post("codeSaved", "/connections/backups/code/saved", {
      payload: Schema.Struct({ id: Id }),
      success: BackupsStatus,
      error: refused,
    }),
  )
  .middleware(SignedIn);
