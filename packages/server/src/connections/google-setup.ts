import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

export type GoogleUrls = {
  readonly authorize: string;
  readonly token: string;
  readonly revoke: string;
  readonly userinfo: string;
  readonly gmailSending: string;
  readonly mail: string;
  readonly calendar: string;
  readonly drive: string;
  readonly sheets: string;
  readonly turnOn: string;
};

const googleUrls: GoogleUrls = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
  gmailSending: "https://gmailmcp.googleapis.com/mcp/v1",
  mail: "https://gmail.googleapis.com/gmail/v1",
  calendar: "https://www.googleapis.com/calendar/v3",
  drive: "https://www.googleapis.com/drive/v3",
  sheets: "https://sheets.googleapis.com/v4",
  turnOn: "https://console.cloud.google.com/flows/enableapi",
};

const clientName = "google/client";

const Client = Schema.Struct({
  clientId: Schema.String,
  secret: Schema.RedactedFromValue(Schema.String),
});
const SavedClient = Schema.fromJsonString(Client);

const make = Effect.fn("googleSetup.make")(function* (urls: GoogleUrls) {
  const secrets = yield* SecretStore;

  return GoogleSetup.of({
    urls,
    client: secrets.get(clientName).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (value) => Effect.asSome(Schema.decodeEffect(SavedClient)(Redacted.value(value))),
        }),
      ),
      Effect.catchTag("SchemaError", Effect.die),
    ),
    saveClient: (client) =>
      Effect.flatMap(Schema.encodeEffect(SavedClient)(client), (value) =>
        secrets.set(clientName, Redacted.make(value)),
      ).pipe(Effect.catchTag("SchemaError", Effect.die)),
  });
});

export class GoogleSetup extends Context.Service<
  GoogleSetup,
  {
    readonly urls: GoogleUrls;
    readonly client: Effect.Effect<Option.Option<typeof Client.Type>, SecretError>;
    readonly saveClient: (client: typeof Client.Type) => Effect.Effect<void, SecretError>;
  }
>()("lumkin/connections/GoogleSetup") {
  static readonly layerAt = (urls: GoogleUrls) =>
    Layer.effect(GoogleSetup, make(urls)).pipe(Layer.provide(LocalSecrets.shared));

  static readonly layer = GoogleSetup.layerAt(googleUrls);
}
