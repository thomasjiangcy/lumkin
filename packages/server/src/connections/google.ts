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
  Stream,
  SubscriptionRef,
} from "effect";
import { HttpClient, HttpClientError, HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import type { PermissionProblem } from "@lumkin/api";
import type { Permission } from "@lumkin/api/providers.ts";
import { forgetConnected, othersConnected, recordConnected } from "#control/connected.ts";
import { Control } from "#control/control.ts";
import { Member } from "#member/member.ts";
import * as LocalSecrets from "#secrets/local.ts";
import { type SecretError, SecretStore } from "#secrets/store.ts";
import { everything, permissionsIn, reading, scopesFor } from "#google/permissions.ts";
import { markedForApp } from "./google-in-app.ts";
import { GoogleSetup } from "./google-setup.ts";

const signInLasts = Duration.minutes(10);
const revokeLasts = Duration.seconds(10);
const mostKept = 10;
const refreshAhead = Duration.minutes(1);

const provider = "google";
const accountPrefix = "google/account/";

const Tokens = Schema.fromJsonString(
  Schema.Struct({
    access: Schema.String,
    refresh: Schema.String,
    expiresAt: Schema.Int,
    scopes: Schema.optionalKey(Schema.Array(Schema.String)),
    refusedAt: Schema.optionalKey(Schema.Int),
  }),
);
type Tokens = typeof Tokens.Type;

const TokenResponse = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.optionalKey(Schema.String),
  expires_in: Schema.Finite,
  scope: Schema.optionalKey(Schema.String),
});

const UserInfo = Schema.Struct({ email: Schema.String });

export type GoogleSignInProblem =
  | {
      readonly why: "no-client" | "took-too-long" | "code-refused" | "not-kept" | "no-account";
    }
  | { readonly why: "account-gone"; readonly account: string }
  | { readonly why: "google-said"; readonly error: string };

export class GoogleSignInFailed extends Data.TaggedError("GoogleSignInFailed")<{
  readonly problem: GoogleSignInProblem;
}> {}

export interface AskedFor {
  readonly askId: string;
  readonly account: string;
  readonly permission: typeof Permission.Type;
}

export class GoogleNotAllowed extends Data.TaggedError("GoogleNotAllowed")<{
  readonly asked: AskedFor;
  readonly problem: Omit<typeof PermissionProblem.Type, "at">;
}> {}

export class GoogleUnreachable extends Data.TaggedError("GoogleUnreachable") {}

interface Pending {
  readonly verifier: string;
  readonly returnAddress: string;
  readonly expiresAt: number;
  readonly asked: AskedFor | undefined;
}

interface SigningIn {
  readonly inApp?: boolean;
  readonly asked?: AskedFor | undefined;
  readonly again?: string | undefined;
}

const Refusal = Schema.Struct({ error: Schema.Literal("invalid_grant") });

const endsSignIn = (error: { readonly _tag: string }) =>
  turnedDown(error) &&
  HttpClientError.isHttpClientError(error) &&
  error.reason._tag === "StatusCodeError"
    ? HttpIncomingMessage.schemaBodyJson(Refusal)(error.reason.response).pipe(Effect.isSuccess)
    : Effect.succeed(false);

const turnedDown = (error: { readonly _tag: string }) =>
  HttpClientError.isHttpClientError(error) &&
  error.reason._tag === "StatusCodeError" &&
  error.reason.response.status >= 400 &&
  error.reason.response.status < 500;

const scopesIn = ({ scope }: typeof TokenResponse.Type) =>
  scope?.split(" ").filter((each) => each !== "");

const base64url = (bytes: Buffer) => bytes.toString("base64url");
const random = (bytes: number) => base64url(randomBytes(bytes));

const make = Effect.gen(function* () {
  const secrets = yield* SecretStore;
  const control = yield* Control;
  const { id } = yield* Member;
  const { urls, client: savedClient } = yield* GoogleSetup;
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
  const pending = yield* Ref.make<ReadonlyMap<string, Pending>>(new Map());
  const refreshing = yield* Semaphore.make(1);
  const refusals = yield* SubscriptionRef.make(0);
  const usedByOthers = (account: string) =>
    othersConnected(provider, account, id).pipe(
      Effect.orDie,
      Effect.provideService(Control, control),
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

  const failed = (problem: GoogleSignInProblem) => Effect.fail(new GoogleSignInFailed({ problem }));

  const neededClient = Effect.flatMap(
    savedClient,
    Option.match({
      onNone: () => failed({ why: "no-client" }),
      onSome: Effect.succeed,
    }),
  );

  const grant = (form: Record<string, string>) =>
    client
      .execute(HttpClientRequest.post(urls.token).pipe(HttpClientRequest.bodyUrlParams(form)))
      .pipe(Effect.flatMap(HttpIncomingMessage.schemaBodyJson(TokenResponse)));

  const signIn = Effect.fn("google.signIn")(function* (
    returnAddress: string,
    { inApp = false, asked, again }: SigningIn = {},
  ) {
    const { clientId } = yield* neededClient;
    const kept = again === undefined ? Option.none() : yield* readTokens(again);
    const hint = asked?.account ?? (Option.isSome(kept) ? again : undefined);
    const before = Option.match(kept, {
      onNone: () => [],
      onSome: ({ scopes = everything }) => scopesFor(...permissionsIn(scopes)),
    });
    const verifier = random(32);
    const state = random(16);
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.update(
      pending,
      (previous) =>
        new Map([
          ...[...previous].filter(([, { expiresAt }]) => expiresAt > now).slice(1 - mostKept),
          [
            state,
            { verifier, returnAddress, expiresAt: now + Duration.toMillis(signInLasts), asked },
          ],
        ]),
    );

    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: returnAddress,
      scope: (asked === undefined
        ? [...new Set([...reading, ...before])]
        : scopesFor(asked.permission)
      ).join(" "),
      state: inApp ? markedForApp(state) : state,
      code_challenge: base64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      ...(hint === undefined ? {} : { login_hint: hint }),
    });

    return { url: `${urls.authorize}?${params.toString()}` };
  });

  const checkAllowed = Effect.fnUntraced(function* (
    asked: AskedFor,
    account: string,
    scopes: ReadonlyArray<string>,
  ) {
    const kept = yield* readTokens(asked.account);
    const allowed = permissionsIn(scopes);
    const before = Option.match(kept, {
      onNone: () => [],
      onSome: ({ scopes = [] }) => permissionsIn(scopes),
    });

    if (Option.isNone(kept)) {
      return yield* failed({ why: "account-gone", account: asked.account });
    }
    if (account !== asked.account) {
      return yield* new GoogleNotAllowed({ asked, problem: { why: "other-account", account } });
    }
    if (!allowed.includes(asked.permission)) {
      return yield* new GoogleNotAllowed({ asked, problem: { why: "not-allowed" } });
    }
    if (!before.every((permission) => allowed.includes(permission))) {
      return yield* new GoogleNotAllowed({ asked, problem: { why: "left-out" } });
    }
  });

  const finish = Effect.fn("google.finish")(function* (callback: URLSearchParams) {
    const state = callback.get("state") ?? "";
    const now = yield* Clock.currentTimeMillis;
    const started = yield* Ref.modify(pending, (previous) => {
      const rest = new Map(previous);
      rest.delete(state);

      return [Option.fromUndefinedOr(previous.get(state)), rest];
    });

    if (Option.isNone(started) || started.value.expiresAt <= now) {
      return yield* failed({ why: "took-too-long" });
    }
    const { asked } = started.value;
    const error = callback.get("error");
    if (error === "access_denied" && asked !== undefined) {
      return yield* new GoogleNotAllowed({ asked, problem: { why: "not-allowed" } });
    }
    if (error !== null) {
      return yield* failed({ why: "google-said", error });
    }

    const { clientId, secret } = yield* neededClient;
    const response = yield* grant({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: Redacted.value(secret),
      code: callback.get("code") ?? "",
      code_verifier: started.value.verifier,
      redirect_uri: started.value.returnAddress,
    }).pipe(Effect.catch(() => failed({ why: "code-refused" })));

    if (response.refresh_token === undefined) {
      return yield* failed({ why: "not-kept" });
    }

    const { email } = yield* client
      .execute(
        HttpClientRequest.get(urls.userinfo).pipe(
          HttpClientRequest.bearerToken(response.access_token),
        ),
      )
      .pipe(
        Effect.flatMap(HttpIncomingMessage.schemaBodyJson(UserInfo)),
        Effect.catch(() => failed({ why: "no-account" })),
      );

    const tokens = {
      access: response.access_token,
      refresh: response.refresh_token,
      expiresAt: now + response.expires_in * 1000,
      scopes: scopesIn(response) ?? (asked === undefined ? reading : scopesFor(asked.permission)),
    };

    yield* Effect.gen(function* () {
      if (asked !== undefined) {
        yield* checkAllowed(asked, email, tokens.scopes);
      }
      yield* recordConnected(provider, email, id).pipe(
        Effect.orDie,
        Effect.provideService(Control, control),
      );
      yield* keepTokens(email, tokens);
    }).pipe((effect) => refreshing.withPermit(effect));

    return { account: email, asked };
  });

  const token = Effect.fn("google.token")(
    function* (account: string) {
      const kept = yield* readTokens(account);
      const saved = yield* savedClient;

      if (Option.isNone(kept) || Option.isNone(saved) || kept.value.refusedAt !== undefined) {
        return Option.none();
      }

      const now = yield* Clock.currentTimeMillis;

      if (
        kept.value.scopes !== undefined &&
        now < kept.value.expiresAt - Duration.toMillis(refreshAhead)
      ) {
        return Option.some(Redacted.make(kept.value.access));
      }

      const response = yield* grant({
        grant_type: "refresh_token",
        client_id: saved.value.clientId,
        client_secret: Redacted.value(saved.value.secret),
        refresh_token: kept.value.refresh,
      }).pipe(
        Effect.asSome,
        Effect.catchTag("SchemaError", Effect.die),
        Effect.catch((error) =>
          Effect.flatMap(endsSignIn(error), (ends) =>
            ends ? Effect.succeedNone : Effect.fail(error),
          ),
        ),
      );

      if (Option.isNone(response)) {
        yield* keepTokens(account, { ...kept.value, refusedAt: now });
        yield* SubscriptionRef.update(refusals, (n) => n + 1);
        yield* Effect.logWarning("Google no longer accepts a sign-in");

        return Option.none();
      }

      yield* keepTokens(account, {
        access: response.value.access_token,
        refresh: response.value.refresh_token ?? kept.value.refresh,
        expiresAt: now + response.value.expires_in * 1000,
        scopes: scopesIn(response.value) ?? kept.value.scopes ?? everything,
      });

      return Option.some(Redacted.make(response.value.access_token));
    },
    (effect) => refreshing.withPermit(effect),
  );

  const disconnect = Effect.fn("google.disconnect")(
    function* (account: string) {
      const kept = yield* readTokens(account);

      if (Option.isSome(kept) && !(yield* usedByOthers(account))) {
        yield* client
          .execute(
            HttpClientRequest.post(urls.revoke).pipe(
              HttpClientRequest.bodyUrlParams({ token: kept.value.refresh }),
            ),
          )
          .pipe(
            Effect.catchIf(turnedDown, () => Effect.void),
            Effect.timeout(revokeLasts),
            Effect.tapError((error) =>
              Effect.logWarning(`Couldn't end Lumkin's access at Google: ${error._tag}`),
            ),
            Effect.mapError(() => new GoogleUnreachable()),
          );
      }
      yield* secrets.remove(`${accountPrefix}${account}`);
      yield* forgetConnected(provider, account, id).pipe(
        Effect.orDie,
        Effect.provideService(Control, control),
      );
    },
    (effect) => refreshing.withPermit(effect),
  );

  const accounts = Effect.map(secrets.names, (names) =>
    names
      .filter((name) => name.startsWith(accountPrefix))
      .map((name) => name.slice(accountPrefix.length)),
  );

  return Google.of({
    accounts,
    refused: Effect.map(
      Effect.flatMap(
        accounts,
        Effect.forEach((account) =>
          Effect.map(readTokens(account), (kept) => ({
            account,
            at: Option.getOrUndefined(kept)?.refusedAt,
          })),
        ),
      ),
      (all) => all.flatMap(({ account, at }) => (at === undefined ? [] : [{ account, at }])),
    ),
    changes: Stream.map(SubscriptionRef.changes(refusals), () => undefined),
    signIn,
    finish,
    token,
    scopes: (account) =>
      Effect.map(
        readTokens(account),
        Option.match({ onNone: () => [], onSome: ({ scopes = everything }) => scopes }),
      ),
    usedByOthers,
    disconnect,
  });
}).pipe(Effect.withSpan("google.make"));

export class Google extends Context.Service<
  Google,
  {
    readonly accounts: Effect.Effect<ReadonlyArray<string>, SecretError>;
    readonly refused: Effect.Effect<
      ReadonlyArray<{ readonly account: string; readonly at: number }>,
      SecretError
    >;
    readonly changes: Stream.Stream<void>;
    readonly signIn: (
      returnAddress: string,
      how?: SigningIn,
    ) => Effect.Effect<{ readonly url: string }, GoogleSignInFailed | SecretError>;
    readonly finish: (
      callback: URLSearchParams,
    ) => Effect.Effect<
      { readonly account: string; readonly asked: AskedFor | undefined },
      GoogleSignInFailed | GoogleNotAllowed | SecretError
    >;
    readonly token: (
      account: string,
    ) => Effect.Effect<
      Option.Option<Redacted.Redacted<string>>,
      HttpClientError.HttpClientError | SecretError
    >;
    readonly scopes: (account: string) => Effect.Effect<ReadonlyArray<string>, SecretError>;
    readonly usedByOthers: (account: string) => Effect.Effect<boolean>;
    readonly disconnect: (account: string) => Effect.Effect<void, GoogleUnreachable | SecretError>;
  }
>()("lumkin/connections/Google") {
  static readonly layer = Layer.effect(Google, make).pipe(
    Layer.provide([FetchHttpClient.layer, LocalSecrets.layer]),
  );
}
