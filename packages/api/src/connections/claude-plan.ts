import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const ClaudeStatus = Schema.TaggedUnion({
  Absent: {},
  Ready: {
    signedIn: Schema.Boolean,
    plan: Schema.NullOr(Schema.String),
  },
  Downloading: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  DownloadFailed: {},
});

export const ClaudePlanConnection = Schema.Struct({
  model: Schema.optionalKey(Schema.NonEmptyString),
});

export const ClaudePlanGroup = HttpApiGroup.make("claudePlan")
  .add(
    HttpApiEndpoint.get("status", "/connections/claude", {
      success: ClaudeStatus,
      error: HttpApiError.ServiceUnavailableNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("startDownload", "/connections/claude/download", {
      success: ClaudeStatus,
      error: HttpApiError.ServiceUnavailableNoContent,
    }),
  )
  .add(HttpApiEndpoint.delete("cancelDownload", "/connections/claude/download"))
  .add(
    HttpApiEndpoint.get("signIn", "/connections/claude/sign-in", {
      query: {
        columns: Schema.NumberFromString.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 20, maximum: 400 }),
        ),
        rows: Schema.NumberFromString.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 4, maximum: 200 }),
        ),
      },
    }),
  )
  .add(HttpApiEndpoint.post("connect", "/connections/claude", { payload: ClaudePlanConnection }))
  .middleware(SignedIn);
