import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import { Id } from "./ids.ts";
import { OpensNooks, SignedIn } from "./login.ts";

export const NookScene = Schema.Literals([
  "reading",
  "watering",
  "keys",
  "music",
  "photos",
  "stars",
  "resting",
]);

export const Nook = Schema.Struct({
  id: Id,
  name: Schema.String,
  about: Schema.String,
  scene: Schema.String,
  sharedBy: Schema.NullOr(Schema.Struct({ name: Schema.NullOr(Schema.String) })),
  changedAt: Schema.Int,
});

export const LiveNook = Schema.Struct({
  id: Id,
  name: Schema.String,
  scene: Schema.String,
  version: Schema.Int,
});

export const NookCall = Schema.Struct({
  function: Schema.String,
  input: Schema.Json,
  version: Schema.Int,
});

export const NookAnswer = Schema.Struct({ value: Schema.Json });

export class NookRefused extends Schema.TaggedError<NookRefused>()(
  "NookRefused",
  { message: Schema.String, field: Schema.NullOr(Schema.String) },
  { httpApiStatus: 422 },
) {}

export const NookUpdate = Schema.Struct({ type: Schema.Literals(["listening", "changed"]) });

const nook = { id: Id };

export const NooksGroup = HttpApiGroup.make("nooks")
  .add(
    HttpApiEndpoint.get("live", "/api/nooks/:id", {
      params: nook,
      success: LiveNook,
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("page", "/api/nooks/:id/versions/:version/page", {
      params: { ...nook, version: Schema.NumberFromString.check(Schema.isInt()) },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("call", "/api/nooks/:id/calls", {
      params: nook,
      payload: NookCall,
      success: NookAnswer,
      error: [
        HttpApiError.NotFoundNoContent,
        HttpApiError.ForbiddenNoContent,
        HttpApiError.ConflictNoContent,
        NookRefused,
      ],
    }),
  )
  .add(
    HttpApiEndpoint.post("broke", "/api/nooks/:id/page-failures", {
      params: nook,
      payload: Schema.Struct({ message: Schema.String.check(Schema.isMaxLength(2000)) }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("changes", "/api/nooks/:id/changes", {
      params: nook,
      success: HttpApiSchema.StreamSse({ data: NookUpdate, keepAlive: "20 seconds" }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(OpensNooks)
  .add(
    HttpApiEndpoint.get("list", "/api/nooks", { success: Schema.Array(Nook) }).middleware(SignedIn),
  );
