import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiError, HttpApiGroup } from "effect/http-api";

import { SignedIn } from "../login.ts";

export const TelegramStatus = Schema.Struct({
  bot: Schema.NullOr(Schema.String),
  paired: Schema.Boolean,
  largeFiles: Schema.Boolean,
  groupPrivacy: Schema.Boolean,
});

export const TelegramApp = Schema.Struct({
  id: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 31 - 1 })),
  hash: Schema.Redacted(Schema.NonEmptyString),
});

export const TelegramConnection = Schema.Struct({
  token: Schema.Redacted(Schema.NonEmptyString),
  app: Schema.optionalKey(TelegramApp),
});

export const TelegramGroup = HttpApiGroup.make("telegram")
  .add(HttpApiEndpoint.get("status", "/connections/telegram", { success: TelegramStatus }))
  .add(
    HttpApiEndpoint.post("connect", "/connections/telegram", {
      payload: TelegramConnection,
      success: Schema.Struct({
        username: Schema.String,
        paired: Schema.Boolean,
        groupPrivacy: Schema.Boolean,
      }),
      error: [
        HttpApiError.BadRequestNoContent,
        HttpApiError.ForbiddenNoContent,
        HttpApiError.UnprocessableEntityNoContent,
        HttpApiError.ServiceUnavailableNoContent,
      ],
    }),
  )
  .add(
    HttpApiEndpoint.post("allowLargeFiles", "/connections/telegram/app", {
      payload: TelegramApp,
      error: [
        HttpApiError.BadRequestNoContent,
        HttpApiError.ForbiddenNoContent,
        HttpApiError.NotFoundNoContent,
        HttpApiError.UnprocessableEntityNoContent,
        HttpApiError.ServiceUnavailableNoContent,
      ],
    }),
  )
  .add(
    HttpApiEndpoint.post("pair", "/connections/telegram/pairing", {
      success: Schema.Struct({
        username: Schema.String,
        link: Schema.String,
        expiresAt: Schema.Int,
      }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);
