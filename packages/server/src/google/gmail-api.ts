import { Data, Effect, Redacted, Schedule, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import {
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";

import { howToAllow } from "#connections/connectors.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { EmailFailed } from "#email/services.ts";
import { downloadTime } from "#files/sources.ts";

export class NotThere extends Data.TaggedError("NotThere") {}
class TooFast extends Data.TaggedError("TooFast") {}

const waitsUpToAMinute = {
  schedule: Schedule.jittered(Schedule.exponential("1 second")),
  times: 6,
};

const failed = (message: string) => new EmailFailed({ message });
const unavailable = () => failed("Gmail didn't answer. Try again later.");
const signedOut = () =>
  failed(
    "Google no longer lets Lumkin into that account. The owner can sign in again with settings__connect.",
  );

const Refused = Schema.Struct({
  error: Schema.Struct({
    message: Schema.String,
    errors: Schema.optionalKey(
      Schema.Array(Schema.Struct({ reason: Schema.optionalKey(Schema.String) })),
    ),
  }),
});

export const tokenFor = Effect.fnUntraced(function* (account: string) {
  const google = yield* Google;
  const token = yield* google.token(account).pipe(Effect.mapError(unavailable));

  return yield* Effect.fromOption(token).pipe(Effect.mapError(signedOut));
});

const tooFast = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

const whyRefused = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  const { error } = yield* HttpIncomingMessage.schemaBodyJson(Refused)(response);
  const reasons = (error.errors ?? []).map(({ reason = "" }) => reason);

  if (reasons.some((reason) => tooFast.has(reason))) {
    return new TooFast();
  }
  return failed(
    reasons.includes("insufficientPermissions")
      ? `The owner hasn't let you do that in this account. ${howToAllow}`
      : error.message,
  );
});

export const askGmail = Effect.fn("gmail.ask")(
  function* <A, I>(
    account: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: Schema.Codec<A, I>,
  ) {
    const { urls } = yield* GoogleSetup;
    const token = yield* tokenFor(account);
    const once = yield* HttpClient.HttpClient;
    const client =
      request.method === "GET"
        ? HttpClient.retryTransient(once, {
            times: 2,
            schedule: Schedule.exponential("300 millis"),
          })
        : once;
    const response = yield* client.execute(
      request.pipe(
        HttpClientRequest.prependUrl(`${urls.mail}/users/me/`),
        HttpClientRequest.bearerToken(Redacted.value(token)),
      ),
    );

    switch (response.status) {
      case 200:
        return yield* HttpIncomingMessage.schemaBodyJson(schema)(response);
      case 401:
        return yield* signedOut();
      case 404:
        return yield* new NotThere();
      case 400:
      case 403:
        return yield* yield* whyRefused(response);
      case 429:
        return yield* new TooFast();
      default:
        return yield* unavailable();
    }
  },
  Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
  Effect.timeout(downloadTime),
  Effect.retry({ ...waitsUpToAMinute, while: ({ _tag }) => _tag === "TooFast" }),
  Effect.catchTags({
    TooFast: unavailable,
    HttpClientError: unavailable,
    SchemaError: unavailable,
    TimeoutError: unavailable,
  }),
  Effect.provide(FetchHttpClient.layer),
);
