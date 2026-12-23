import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const SpeechStatus = Schema.TaggedUnion({
  Absent: {},
  DoesNotFit: {},
  Downloading: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  Ready: {},
  DownloadFailed: {},
});

export const SpeechGroup = HttpApiGroup.make("speech")
  .add(
    HttpApiEndpoint.get("status", "/connections/speech", {
      success: SpeechStatus,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("choose", "/connections/speech", {
      success: SpeechStatus,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.delete("cancel", "/connections/speech", {
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .middleware(SignedIn);
