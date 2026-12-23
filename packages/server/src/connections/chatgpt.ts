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

export const providerName = "ChatGPT plan";

export const issuer = "https://auth.openai.com";
const redirectUri = "http://127.0.0.1:1455/auth/callback";
const resource = "https://api.openai.com/v1";
const planScope = "chatgpt.tokens.use.direct";
const scope = `openid profile email offline_access resource.invoke ${planScope}`;
const registering = "dynamic_agent_client";

const signInLasts = Duration.minutes(10);
const mostKept = 10;
const refreshAhead = Duration.minutes(1);

const secretName = "chatgpt";

const Tokens = Schema.Struct({
  access: Schema.String,
  refresh: Schema.String,
  expiresAt: Schema.Int,
});

const Kept = Schema.fromJsonString(
  Schema.Struct({
    hostId: Schema.String,
    clientId: Schema.NullOr(Schema.String),
    tokens: Schema.NullOr(Schema.Union([Tokens, Schema.Literal("refused")])),
  }),
);
type Kept = typeof Kept.Type;

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  expires_in: Schema.Finite,
  scope: Schema.optionalKey(Schema.String),
});

export class SignInFailed extends Data.TaggedError("SignInFailed")<{
  readonly reason: string;
}> {}

interface Pending {
  readonly verifier: string;
  readonly expiresAt: number;
}

const base64url = (bytes: Buffer) => bytes.toString("base64url");
const random = (bytes: number) => base64url(randomBytes(bytes));

export const make = Effect.fn("chatgpt.make")(function* (issuerUrl: string) {
  const secrets = yield* SecretStore;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const pending = yield* Ref.make<ReadonlyMap<string, Pending>>(new Map());
  const refreshing = yield* Semaphore.make(1);

  const read = secrets.get(secretName).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.asSome(Schema.decodeEffect(Kept)(Redacted.value(value))),
      }),
    ),
    Effect.catchTag("SchemaError", Effect.die),
  );

  const keep = (kept: Kept) =>
    Effect.flatMap(Schema.encodeEffect(Kept)(kept), (value) =>
      secrets.set(secretName, Redacted.make(value)),
    ).pipe(Effect.catchTag("SchemaError", Effect.die));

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
      params.set("agent_name_hint", "Lumkin");
    }

    return { url: `${issuerUrl}/api/accounts/authorize?${params.toString()}` };
  }).pipe(Effect.withSpan("chatgpt.signIn"));

  const finish = Effect.fn("chatgpt.finish")(function* (address: Redacted.Redacted<string>) {
    const failed = (reason: string) => Effect.fail(new SignInFailed({ reason }));
    const pasted = Redacted.value(address).trim();
    const callback = URL.parse(pasted) ?? URL.parse(`http://${pasted}`);

    if (callback === null) {
      return yield* failed("what was pasted isn't an address");
    }

    const got = callback.searchParams;
    const state = got.get("state") ?? "";
    const now = yield* Clock.currentTimeMillis;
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

    if (
      Option.isNone(kept) ||
      kept.value.tokens === null ||
      kept.value.tokens === "refused" ||
      kept.value.clientId === null
    ) {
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
      yield* keep({ ...kept.value, tokens: "refused" });
      yield* Effect.logWarning("OpenAI no longer accepts the ChatGPT sign-in");

      return Option.none();
    }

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
    readonly signIn: Effect.Effect<{ readonly url: string }, SecretError>;
    readonly finish: (
      address: Redacted.Redacted<string>,
    ) => Effect.Effect<void, SignInFailed | SecretError>;
    readonly signedIn: Effect.Effect<boolean, SecretError>;
    readonly forget: Effect.Effect<void, SecretError>;
    readonly token: Effect.Effect<
      Option.Option<Redacted.Redacted<string>>,
      HttpClientError.HttpClientError | SecretError
    >;
  }
>()("lumkin/connections/ChatGpt") {
  static readonly layerAt = (issuerUrl: string) => Layer.effect(ChatGpt, make(issuerUrl));

  static readonly layer = ChatGpt.layerAt(issuer).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(LocalSecrets.layer),
  );
}
