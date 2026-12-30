import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const WhatsAppStatus = Schema.Struct({
  number: Schema.NullOr(Schema.String),
  paired: Schema.Boolean,
});

export const WhatsAppProblem = Schema.Literals(["unlinked", "blocked", "outdated"]);

export const Linking = Schema.Union([
  Schema.Struct({ type: Schema.Literal("starting") }),
  Schema.Struct({ type: Schema.Literal("code"), qr: Schema.String }),
  Schema.Struct({ type: Schema.Literal("linked"), number: Schema.String, paired: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("failed"),
    why: Schema.Literals(["expired", "needs-passkey", "unavailable"]),
  }),
]);

export const WhatsAppGroup = HttpApiGroup.make("whatsapp")
  .add(HttpApiEndpoint.get("status", "/connections/whatsapp", { success: WhatsAppStatus }))
  .add(
    HttpApiEndpoint.post("link", "/connections/whatsapp", {
      success: HttpApiSchema.StreamSse({ data: Linking, keepAlive: "20 seconds" }),
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("pair", "/connections/whatsapp/pairing", {
      success: Schema.Struct({ link: Schema.String, expiresAt: Schema.Int }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);
