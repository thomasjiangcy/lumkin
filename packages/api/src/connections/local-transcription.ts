import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const LocalTranscriptionStatus = Schema.TaggedUnion({
  Absent: {},
  DoesNotFit: {},
  Downloading: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  Ready: {},
  DownloadFailed: {},
});

export const LocalTranscriptionGroup = HttpApiGroup.make("localTranscription")
  .add(
    HttpApiEndpoint.get("status", "/connections/transcription/local", {
      success: LocalTranscriptionStatus,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("choose", "/connections/transcription/local", {
      success: LocalTranscriptionStatus,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.delete("cancel", "/connections/transcription/local", {
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .middleware(SignedIn);
