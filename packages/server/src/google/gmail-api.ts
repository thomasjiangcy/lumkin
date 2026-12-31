import { Effect, type Schema } from "effect";
import { HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { GoogleSetup } from "#connections/google-setup.ts";
import { EmailFailed } from "#email/services.ts";
import { type GoogleRefused, googleAt } from "./api.ts";

const google = googleAt("Gmail");

const failed = ({ message }: GoogleRefused) => new EmailFailed({ message });

export const tokenFor = (account: string) => Effect.mapError(google.tokenFor(account), failed);

export const askGmail = Effect.fn("gmail.ask")(
  function* <A, I>(
    account: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: Schema.Codec<A, I>,
  ) {
    const { urls } = yield* GoogleSetup;

    return yield* google.ask(
      account,
      HttpClientRequest.prependUrl(request, `${urls.mail}/users/me/`),
      HttpIncomingMessage.schemaBodyJson(schema),
    );
  },
  Effect.catchTag("GoogleRefused", failed),
);
