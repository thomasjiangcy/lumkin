import { createHash, randomBytes, randomUUID } from "node:crypto";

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

/**
 * OpenAI's sign-in, which lets an app use the owner's ChatGPT plan through OpenAI's own API. The
 * owner signs in on OpenAI's site, which then sends their browser to this address on their own
 * machine. Lumkin isn't there, so the page doesn't load, and the owner pastes its address back.
 */
export const issuer = "https://auth.openai.com";
const redirectUri = "http://127.0.0.1:1455/auth/callback";
const resource = "https://api.openai.com/v1";
// The last one is what allows using the plan.
const planScope = "chatgpt.tokens.use.direct";
const scope = `openid profile email offline_access resource.invoke ${planScope}`;
// Used to register the first time. OpenAI then gives this host a client id of its own.
const registering = "dynamic_agent_client";

/** How long the owner has to sign in and paste the address back. */
const signInLasts = Duration.minutes(10);
// Anyone signed in as the owner can start one, so past this the oldest are forgotten.
const mostKept = 10;
// Refreshed a little early, so a token doesn't expire on its way.
const refreshAhead = Duration.minutes(1);

const secretName = "chatgpt";

const Tokens = Schema.Struct({
  access: Schema.String,
  refresh: Schema.String,
  expiresAt: Schema.Int,
});

/** What's kept, as one secret. */
const Kept = Schema.fromJsonString(
  Schema.Struct({
    // Who this host is to OpenAI, made once, and the client id OpenAI gave it.
    hostId: Schema.String,
    clientId: Schema.NullOr(Schema.String),
    tokens: Schema.NullOr(Tokens),
  }),
);
type Kept = typeof Kept.Type;

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  expires_in: Schema.Finite,
  scope: Schema.optionalKey(Schema.String),
});

/** Why a pasted address didn't sign in. Says nothing secret, so it can be logged. */
export class SignInFailed extends Data.TaggedError("SignInFailed")<{
  readonly reason: string;
}> {}

interface Pending {
  readonly verifier: string;
  readonly expiresAt: number;
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");
const random = (bytes: number) => base64url(randomBytes(bytes));

/** `issuerUrl` is where OpenAI's sign-in is, given for tests. */
export const make = Effect.fn("chatgpt.make")(function* (issuerUrl: string) {
  const secrets = yield* SecretStore;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const pending = yield* Ref.make<ReadonlyMap<string, Pending>>(new Map());
  // Each refresh token works once, so two refreshes at once would lose the sign-in.
  const refreshing = yield* Semaphore.make(1);

  const read = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.asSome(Schema.decodeEffect(Kept)(Redacted.value(value))),
      }),
    ),
    // Only Lumkin writes it, so it can only be unreadable through a bug.
    Effect.catchTag("SchemaError", Effect.die),
  );

  const keep = (kept: Kept) =>
    Effect.flatMap(Schema.encodeEffect(Kept)(kept), (value) =>
      secrets.set(secretName, Redacted.make(value)),
    ).pipe(Effect.catchTag("SchemaError", Effect.die));

  /** Asks OpenAI for tokens. */
  const grant = (form: Record<string, string>) =>
    client
      .execute(
        HttpClientRequest.post(`${issuerUrl}/api/accounts/oauth/token`).pipe(
          HttpClientRequest.bodyUrlParams({ ...form, resource }),
        ),
      )
      .pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(TokenResponse)));

  const tokensFrom = (response: typeof TokenResponse.Type) =>
    Effect.map(Clock.currentTimeMillis, (now) => ({
      access: response.access_token,
      refresh: response.refresh_token,
      expiresAt: now + response.expires_in * 1000,
    }));

  const signIn = Effect.gen(function* () {
    const kept = Option.getOrElse(yield* read, (): Kept => ({
      hostId: `urn:uuid:${randomUUID()}`,
      clientId: null,
      tokens: null,
    }));
    // So that signing in again is the same host, and keeps its client id.
    yield* keep(kept);

    const verifier = random(32);
    const state = random(16);
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.update(
      pending,
      (previous) =>
        new Map([
          ...[...previous].filter(([, { expiresAt }]) => expiresAt > now).slice(1 - mostKept),
          [state, { verifier, expiresAt: now + Duration.toMillis(signInLasts) }],
        ]),
    );

    const params = new URLSearchParams({
      response_type: "code",
      client_id: kept.clientId ?? registering,
      redirect_uri: redirectUri,
      scope,
      resource,
      state,
      nonce: random(16),
      code_challenge: base64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      ext_agent_host_id: kept.hostId,
    });
    if (kept.clientId === null) {
      // The name OpenAI shows the owner.
      params.set("agent_name_hint", "Lumkin");
    }

    return { url: `${issuerUrl}/api/accounts/authorize?${params.toString()}` };
  }).pipe(Effect.withSpan("chatgpt.signIn"));

  const finish = Effect.fn("chatgpt.finish")(function* (address: Redacted.Redacted<string>) {
    const failed = (reason: string) => Effect.fail(new SignInFailed({ reason }));
    const callback = URL.parse(Redacted.value(address).trim());

    if (callback === null) {
      return yield* failed("what was pasted isn't an address");
    }

    const got = callback.searchParams;
    const state = got.get("state") ?? "";
    const now = yield* Clock.currentTimeMillis;
    // Each can be used once.
    const started = yield* Ref.modify(pending, (previous) => {
      const rest = new Map(previous);
      rest.delete(state);

      return [Option.fromUndefinedOr(previous.get(state)), rest];
    });

    if (Option.isNone(started) || started.value.expiresAt <= now) {
      return yield* failed("it isn't from a sign-in that was started here, or it took too long");
    }
    const error = got.get("error");
    if (error !== null) {
      return yield* failed(`OpenAI said ${error}`);
    }

    const kept = yield* Effect.flatMap(read, (option) =>
      Option.match(option, {
        onNone: () => failed("nothing was kept when it started"),
        onSome: Effect.succeed,
      }),
    );
    // The first time, OpenAI says here which client id it gave this host.
    const clientId = got.get("client_id") ?? kept.clientId;
    if (clientId === null) {
      return yield* failed("OpenAI gave no client id");
    }

    const response = yield* grant({
      grant_type: "authorization_code",
      client_id: clientId,
      code: got.get("code") ?? "",
      code_verifier: started.value.verifier,
      redirect_uri: redirectUri,
    }).pipe(Effect.catch(() => failed("OpenAI didn't take the code")));

    if (!(response.scope ?? "").split(" ").includes(planScope)) {
      return yield* failed("OpenAI didn't allow using the plan");
    }

    yield* keep({ ...kept, clientId, tokens: yield* tokensFrom(response) });
  });

  const token = Effect.gen(function* () {
    const kept = yield* read;

    if (Option.isNone(kept) || kept.value.tokens === null || kept.value.clientId === null) {
      return Option.none();
    }

    const { tokens, clientId } = kept.value;
    const now = yield* Clock.currentTimeMillis;

    if (now < tokens.expiresAt - Duration.toMillis(refreshAhead)) {
      return Option.some(Redacted.make(tokens.access));
    }

    const response = yield* grant({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: tokens.refresh,
    }).pipe(
      Effect.asSome,
      // OpenAI turned it down, so the owner signs in again.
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
      yield* keep({ ...kept.value, tokens: null });
      yield* Effect.logWarning("OpenAI no longer accepts the ChatGPT sign-in");

      return Option.none();
    }

    // The refresh token is new too, and the old one no longer works.
    yield* keep({ ...kept.value, tokens: yield* tokensFrom(response.value) });

    return Option.some(Redacted.make(response.value.access_token));
  }).pipe((effect) => refreshing.withPermit(effect), Effect.withSpan("chatgpt.token"));

  const signedIn = Effect.map(read, (kept) => Option.isSome(kept) && kept.value.tokens !== null);

  const forget = read.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (kept) => keep({ ...kept, tokens: null }),
      }),
    ),
    (effect) => refreshing.withPermit(effect),
  );

  return ChatGpt.of({ signIn, finish, signedIn, forget, token });
});

export class ChatGpt extends Context.Service<
  ChatGpt,
  {
    /** Where the owner signs in. */
    readonly signIn: Effect.Effect<{ readonly url: string }, SecretError>;
    /** Finishes signing in, from the address the owner's browser ended up on. */
    readonly finish: (
      address: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SignInFailed | SecretError>;
    /** Whether the owner has signed in, and OpenAI still accepted it when last asked. */
    readonly signedIn: Effect.Effect<boolean, SecretError>;
    /** Forgets the sign-in, but not who this host is, so signing in again keeps its client id. */
    readonly forget: Effect.Effect<void, SecretError>;
    /**
     * A token for OpenAI's API, refreshed when it's about to expire. None if the owner hasn't
     * signed in, or OpenAI no longer accepts the sign-in.
     */
    readonly token: Effect.Effect<
      Option.Option<Redacted.Redacted<string>>,
      HttpClientError.HttpClientError | SecretError
    >;
  }
>()("lumkin/connections/ChatGpt") {
  static readonly layerAt = (issuerUrl: string) => Layer.effect(ChatGpt, make(issuerUrl));

  /** Signed in with OpenAI itself, kept with the other secrets. */
  static readonly layer = ChatGpt.layerAt(issuer).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(LocalSecrets.layer),
  );
}
