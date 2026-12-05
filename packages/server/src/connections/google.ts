import { createHash, randomBytes } from "node:crypto";

import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
  Semaphore,
} from "effect";
import {
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  HttpIncomingMessage,
} from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";

/** Where Google's sign-in and its MCP servers are. Tests give their own. */
export type GoogleUrls = {
  readonly authorize: string;
  readonly token: string;
  readonly userinfo: string;
  readonly gmail: string;
  readonly calendar: string;
};

// The `v1self` servers leave out what needs the owner to approve it on Google's side, such as
// sending mail, which Lumkin can't ask for yet.
export const googleUrls: GoogleUrls = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
  gmail: "https://gmailmcp.googleapis.com/mcp/v1self",
  calendar: "https://calendarmcp.googleapis.com/mcp/v1self",
};

const scope = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.freebusy",
  "https://www.googleapis.com/auth/calendar.events.readonly",
  "https://www.googleapis.com/auth/calendar.events",
].join(" ");

const signInLasts = Duration.minutes(10);
const mostKept = 10;
const refreshAhead = Duration.minutes(1);

const clientName = "google/client";
const accountPrefix = "google/account/";

const Client = Schema.fromJsonString(
  Schema.Struct({ clientId: Schema.String, secret: Schema.String }),
);

const Tokens = Schema.fromJsonString(
  Schema.Struct({ access: Schema.String, refresh: Schema.String, expiresAt: Schema.Int }),
);
type Tokens = typeof Tokens.Type;

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optionalKey(Schema.String),
  expires_in: Schema.Finite,
});

const UserInfo = Schema.Struct({ email: Schema.String });

/** Why signing in didn't finish. Says nothing secret, so it can be logged. */
export class GoogleSignInFailed extends Data.TaggedError("GoogleSignInFailed")<{
  readonly reason: string;
}> {}

interface Pending {
  readonly verifier: string;
  readonly returnAddress: string;
  readonly expiresAt: number;
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");
const random = (bytes: number) => base64url(randomBytes(bytes));

export const make = Effect.fn("google.make")(function* (urls: GoogleUrls) {
  const secrets = yield* SecretStore;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const pending = yield* Ref.make<ReadonlyMap<string, Pending>>(new Map());
  const refreshing = yield* Semaphore.make(1);

  const readClient = secrets.get(clientName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.asSome(Schema.decodeEffect(Client)(Redacted.value(value))),
      }),
    ),
    // Only Lumkin writes it, so it can only be unreadable through a bug.
    Effect.catchTag("SchemaError", Effect.die),
  );
  const readTokens = (account: string) =>
    secrets.get(`${accountPrefix}${account}`).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (value) => Effect.asSome(Schema.decodeEffect(Tokens)(Redacted.value(value))),
        }),
      ),
      Effect.catchTag("SchemaError", Effect.die),
    );
  const keepTokens = (account: string, tokens: Tokens) =>
    Effect.flatMap(Schema.encodeEffect(Tokens)(tokens), (value) =>
      secrets.set(`${accountPrefix}${account}`, Redacted.make(value)),
    ).pipe(Effect.catchTag("SchemaError", Effect.die));

  const failed = (reason: string) => Effect.fail(new GoogleSignInFailed({ reason }));

  const savedClient = Effect.flatMap(
    readClient,
    Option.match({
      onNone: () => failed("no Google client is saved"),
      onSome: Effect.succeed,
    }),
  );

  const grant = (form: Record<string, string>) =>
    client
      .execute(HttpClientRequest.post(urls.token).pipe(HttpClientRequest.bodyUrlParams(form)))
      .pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(TokenResponse)));

  const signIn = Effect.fn("google.signIn")(function* (returnAddress: string) {
    const { clientId } = yield* savedClient;
    const verifier = random(32);
    const state = random(16);
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.update(
      pending,
      (previous) =>
        new Map([
          ...[...previous].filter(([, { expiresAt }]) => expiresAt > now).slice(1 - mostKept),
          [state, { verifier, returnAddress, expiresAt: now + Duration.toMillis(signInLasts) }],
        ]),
    );

    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: returnAddress,
      scope,
      state,
      code_challenge: base64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      // A refresh token, so the account stays signed in. Google gives one only on consent.
      access_type: "offline",
      prompt: "consent",
    });

    return { url: `${urls.authorize}?${params.toString()}` };
  });

  const finish = Effect.fn("google.finish")(function* (callback: URLSearchParams) {
    const state = callback.get("state") ?? "";
    const now = yield* Clock.currentTimeMillis;
    // Each can be used once.
    const started = yield* Ref.modify(pending, (previous) => {
      const rest = new Map(previous);
      rest.delete(state);

      return [Option.fromUndefinedOr(previous.get(state)), rest];
    });

    if (Option.isNone(started) || started.value.expiresAt <= now) {
      return yield* failed("it isn't from a sign-in started here, or it took too long");
    }
    const error = callback.get("error");
    if (error !== null) {
      return yield* failed(`Google said ${error}`);
    }

    const { clientId, secret } = yield* savedClient;
    const response = yield* grant({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: secret,
      code: callback.get("code") ?? "",
      code_verifier: started.value.verifier,
      redirect_uri: started.value.returnAddress,
    }).pipe(Effect.catch(() => failed("Google didn't take the code")));

    if (response.refresh_token === undefined) {
      return yield* failed("Google didn't let Lumkin stay signed in");
    }

    const { email } = yield* client
      .execute(
        HttpClientRequest.get(urls.userinfo).pipe(
          HttpClientRequest.bearerToken(response.access_token),
        ),
      )
      .pipe(
        Effect.flatMap(HttpIncomingMessage.schemaBodyJson(UserInfo)),
        Effect.catch(() => failed("Google didn't say which account it is")),
      );

    yield* keepTokens(email, {
      access: response.access_token,
      refresh: response.refresh_token,
      expiresAt: now + response.expires_in * 1000,
    });

    return email;
  });

  const token = Effect.fn("google.token")(
    function* (account: string) {
      const kept = yield* readTokens(account);
      const saved = yield* readClient;

      if (Option.isNone(kept) || Option.isNone(saved)) {
        return Option.none();
      }

      const now = yield* Clock.currentTimeMillis;

      if (now < kept.value.expiresAt - Duration.toMillis(refreshAhead)) {
        return Option.some(Redacted.make(kept.value.access));
      }

      const response = yield* grant({
        grant_type: "refresh_token",
        client_id: saved.value.clientId,
        client_secret: saved.value.secret,
        refresh_token: kept.value.refresh,
      }).pipe(
        Effect.asSome,
        // Google turned it down, so the owner signs in again.
        Effect.catchIf(
          (error) =>
            error._tag === "HttpClientError" &&
            error.reason._tag === "StatusCodeError" &&
            error.reason.response.status >= 400 &&
            error.reason.response.status < 500,
          () => Effect.succeedNone,
        ),
        Effect.catchTag("SchemaError", Effect.die),
      );

      if (Option.isNone(response)) {
        yield* Effect.logWarning("Google no longer accepts a sign-in");

        return Option.none();
      }

      yield* keepTokens(account, {
        access: response.value.access_token,
        refresh: response.value.refresh_token ?? kept.value.refresh,
        expiresAt: now + response.value.expires_in * 1000,
      });

      return Option.some(Redacted.make(response.value.access_token));
    },
    (effect) => refreshing.withPermit(effect),
  );

  return Google.of({
    urls,
    saveClient: ({ clientId, secret }) =>
      Effect.flatMap(
        Schema.encodeEffect(Client)({ clientId, secret: Redacted.value(secret) }),
        (value) => secrets.set(clientName, Redacted.make(value)),
      ).pipe(Effect.catchTag("SchemaError", Effect.die)),
    clientSaved: Effect.map(readClient, Option.isSome),
    accounts: Effect.map(secrets.names, (names) =>
      names
        .filter((name) => name.startsWith(accountPrefix))
        .map((name) => name.slice(accountPrefix.length)),
    ),
    signIn,
    finish,
    token,
  });
});

/**
 * Google accounts, signed in through a client the owner made in their own Google Cloud, since
 * Google lets no app register by itself. One client serves every account.
 */
export class Google extends Context.Service<
  Google,
  {
    readonly urls: GoogleUrls;
    readonly saveClient: (client: {
      readonly clientId: string;
      readonly secret: Redacted.Redacted<string>;
    }) => Effect.Effect<void, SecretError>;
    readonly clientSaved: Effect.Effect<boolean, SecretError>;
    /** The accounts signed in, by email address. */
    readonly accounts: Effect.Effect<ReadonlyArray<string>, SecretError>;
    /** Where the owner signs in, which sends them back to `returnAddress`. */
    readonly signIn: (
      returnAddress: string,
    ) => Effect.Effect<{ readonly url: string }, GoogleSignInFailed | SecretError>;
    /** Finishes signing in, from what Google sent back. Returns the account. */
    readonly finish: (
      callback: URLSearchParams,
    ) => Effect.Effect<string, GoogleSignInFailed | SecretError>;
    /**
     * A token for the account, refreshed when it's about to expire. None if it isn't signed in,
     * or Google no longer accepts the sign-in.
     */
    readonly token: (
      account: string,
    ) => Effect.Effect<
      Option.Option<Redacted.Redacted<string>>,
      HttpClientError.HttpClientError | SecretError
    >;
  }
>()("lumkin/connections/Google") {
  static readonly layerAt = (urls: GoogleUrls) => Layer.effect(Google, make(urls));

  /** Google itself, with the accounts kept with the other secrets. */
  static readonly layer = Google.layerAt(googleUrls).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(LocalSecrets.layer),
  );
}
