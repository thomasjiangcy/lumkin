import { Effect, Option, Redacted, Schedule, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { EmailFailed } from "#email/services.ts";
import { downloadTime } from "#files/sources.ts";

const failed = (message: string) => new EmailFailed({ message });
const signedOut =
  "Google no longer lets Lumkin into that account. The owner can sign in again with settings__connect.";
const unavailable = "Gmail didn't answer. Try again later.";
const missing = "That attachment isn't there any more.";

const Body = Schema.Struct({
  attachmentId: Schema.optionalKey(Schema.String),
  data: Schema.optionalKey(Schema.Uint8ArrayFromBase64Url),
});

interface Part {
  readonly partId?: string;
  readonly filename?: string;
  readonly mimeType?: string;
  readonly body?: typeof Body.Type;
  readonly parts?: ReadonlyArray<Part>;
}

interface EncodedPart {
  readonly partId?: string;
  readonly filename?: string;
  readonly mimeType?: string;
  readonly body?: typeof Body.Encoded;
  readonly parts?: ReadonlyArray<EncodedPart>;
}

const Part = Schema.Struct({
  partId: Schema.optionalKey(Schema.String),
  filename: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Body),
  parts: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<Part, EncodedPart> => Part)),
  ),
});

const Message = Schema.Struct({ payload: Schema.optionalKey(Part) });

const partNamed = (part: Part, id: string): Part | undefined =>
  part.partId === id
    ? part
    : part.parts?.map((inner) => partNamed(inner, id)).find((found) => found !== undefined);

export const attachmentIn = Effect.fn("google.attachment")(function* (
  account: string,
  message: string,
  id: string,
) {
  const google = yield* Google;
  const { urls } = yield* GoogleSetup;
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("300 millis") }),
  );
  const at = `${urls.mail}/users/me/messages/${encodeURIComponent(message)}`;

  const read = Effect.fnUntraced(
    function* <A, I>(address: string, schema: Schema.Codec<A, I>) {
      const token = yield* google.token(account).pipe(Effect.map(Option.getOrUndefined));

      if (token === undefined) {
        return yield* failed(signedOut);
      }
      const response = yield* client.execute(
        HttpClientRequest.bearerToken(HttpClientRequest.get(address), Redacted.value(token)),
      );

      switch (response.status) {
        case 200:
          return yield* HttpIncomingMessage.schemaBodyJson(schema)(response);
        case 401:
          return yield* failed(signedOut);
        case 400:
        case 404:
          return yield* failed(missing);
        default:
          return yield* failed(unavailable);
      }
    },
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.timeout(downloadTime),
    Effect.catchTags({
      SecretError: () => failed(unavailable),
      HttpClientError: () => failed(unavailable),
      SchemaError: () => failed(unavailable),
      TimeoutError: () => failed(unavailable),
    }),
  );
  const { payload = {} } = yield* read(`${at}?format=full`, Message);

  const { filename = "", mimeType = "", body } = partNamed(payload, id) ?? {};

  if (body === undefined) {
    return yield* failed(missing);
  }
  const { data } =
    body.attachmentId === undefined
      ? body
      : yield* read(`${at}/attachments/${encodeURIComponent(body.attachmentId)}`, Body);

  return { name: filename, type: mimeType, contents: data ?? new Uint8Array() };
}, Effect.provide(FetchHttpClient.layer));
