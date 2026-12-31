import { Data, Effect, Redacted, Schedule, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import {
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
  HttpIncomingMessage,
} from "effect/http";

import { howToAllow } from "#connections/connectors.ts";
import { Google } from "#connections/google.ts";
import { downloadTime } from "#files/sources.ts";

export class NotThere extends Data.TaggedError("NotThere") {}
class TooFast extends Data.TaggedError("TooFast") {}

export class GoogleRefused extends Data.TaggedError("GoogleRefused")<{
  readonly why: "unavailable" | "signed-out" | "not-allowed" | "turned-off" | "too-large" | "other";
  readonly message: string;
}> {}

const waitsUpToAMinute = {
  schedule: Schedule.jittered(Schedule.exponential("1 second")),
  times: 6,
};

const Reasons = Schema.optionalKey(
  Schema.Array(Schema.Struct({ reason: Schema.optionalKey(Schema.String) })),
);

const Refused = Schema.Struct({
  error: Schema.Struct({ message: Schema.String, errors: Reasons, details: Reasons }),
});

const tooFast = ["rateLimitExceeded", "userRateLimitExceeded", "RATE_LIMIT_EXCEEDED"];
const notAllowed = ["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"];
const turnedOff = ["accessNotConfigured", "SERVICE_DISABLED"];
const tooLarge = ["exportSizeLimitExceeded"];

const whyRefused = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
  const {
    error: { message, errors = [], details = [] },
  } = yield* HttpIncomingMessage.schemaBodyJson(Refused)(response);
  const reasons = new Set([...errors, ...details].map(({ reason = "" }) => reason));
  const isFor = (known: ReadonlyArray<string>) => known.some((reason) => reasons.has(reason));

  if (isFor(tooFast)) {
    return new TooFast();
  }
  if (isFor(turnedOff)) {
    return new GoogleRefused({ why: "turned-off", message });
  }
  if (isFor(tooLarge)) {
    return new GoogleRefused({ why: "too-large", message });
  }
  return isFor(notAllowed)
    ? new GoogleRefused({
        why: "not-allowed",
        message: `The owner hasn't let you do that in this account. ${howToAllow}`,
      })
    : new GoogleRefused({ why: "other", message });
});

export const googleAt = (service: string) => {
  const unavailable = () =>
    new GoogleRefused({
      why: "unavailable",
      message: `${service} didn't answer. Try again later.`,
    });
  const signedOut = () =>
    new GoogleRefused({
      why: "signed-out",
      message:
        "Google no longer lets Lumkin into that account. The owner can sign in again with settings__connect.",
    });

  const tokenFor = Effect.fnUntraced(function* (account: string) {
    const google = yield* Google;
    const token = yield* google.token(account).pipe(Effect.mapError(unavailable));

    return yield* Effect.fromOption(token).pipe(Effect.mapError(signedOut));
  });

  const ask = Effect.fn("google.ask")(
    function* <A>(
      account: string,
      request: HttpClientRequest.HttpClientRequest,
      read: (
        response: HttpClientResponse.HttpClientResponse,
      ) => Effect.Effect<A, HttpClientError.HttpClientError | Schema.SchemaError>,
    ) {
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
        HttpClientRequest.bearerToken(request, Redacted.value(token)),
      );

      switch (response.status) {
        case 200:
          return yield* read(response);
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

  return { tokenFor, ask };
};
