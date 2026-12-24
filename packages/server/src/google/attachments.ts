import { Data, Effect, Option, Redacted, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/http";

import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { downloadTime } from "#files/sources.ts";

export class SignedOut extends Data.TaggedError("EmailSignedOut") {}

export class NoSuchEmail extends Data.TaggedError("NoSuchEmail") {}

export class EmailUnavailable extends Data.TaggedError("EmailUnavailable") {}

const Body = Schema.Struct({
  attachmentId: Schema.optionalKey(Schema.String),
  data: Schema.optionalKey(Schema.Uint8ArrayFromBase64Url),
});

interface Part {
  readonly filename?: string;
  readonly mimeType?: string;
  readonly body?: typeof Body.Type;
  readonly parts?: ReadonlyArray<Part>;
}

interface EncodedPart {
  readonly filename?: string;
  readonly mimeType?: string;
  readonly body?: typeof Body.Encoded;
  readonly parts?: ReadonlyArray<EncodedPart>;
}

const Part = Schema.Struct({
  filename: Schema.optionalKey(Schema.String),
  mimeType: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Body),
  parts: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<Part, EncodedPart> => Part)),
  ),
});

const Message = Schema.Struct({ payload: Schema.optionalKey(Part) });

const attachedTo = ({
  filename = "",
  mimeType = "",
  body,
  parts = [],
}: Part): ReadonlyArray<{
  readonly name: string;
  readonly mediaType: string;
  readonly body: typeof Body.Type;
}> => [
  ...(filename === "" || body === undefined ? [] : [{ name: filename, mediaType: mimeType, body }]),
  ...parts.flatMap(attachedTo),
];

export const attachmentsOf = Effect.fn("google.attachments")(function* (
  account: string,
  message: string,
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
        return yield* new SignedOut();
      }
      const response = yield* client.execute(
        HttpClientRequest.bearerToken(HttpClientRequest.get(address), Redacted.value(token)),
      );

      switch (response.status) {
        case 200:
          return yield* HttpIncomingMessage.schemaBodyJson(schema)(response);
        case 401:
          return yield* new SignedOut();
        case 400:
        case 404:
          return yield* new NoSuchEmail();
        default:
          return yield* new EmailUnavailable();
      }
    },
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.timeout(downloadTime),
    Effect.catchTags({
      SecretError: () => new EmailUnavailable(),
      HttpClientError: () => new EmailUnavailable(),
      SchemaError: () => new EmailUnavailable(),
      TimeoutError: () => new EmailUnavailable(),
    }),
  );
  const { payload = {} } = yield* read(`${at}?format=full`, Message);

  return attachedTo(payload).map(({ name, mediaType, body: { attachmentId, data } }) => ({
    name,
    mediaType,
    contents:
      attachmentId === undefined
        ? Effect.succeed(data ?? new Uint8Array())
        : Effect.map(
            read(`${at}/attachments/${encodeURIComponent(attachmentId)}`, Body),
            (body) => body.data ?? new Uint8Array(),
          ),
  }));
});
