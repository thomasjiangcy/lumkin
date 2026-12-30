import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import type { SqlClient } from "effect/sql";

import { MemberApi } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";
import { capital } from "@lumkin/words/capital.ts";
import { en, type Words } from "@lumkin/words/en.ts";
import { inTurn } from "@lumkin/words/in-turn.ts";
import { isOperator } from "#control/members.ts";
import { publicUrl } from "#login/public-url.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";
import {
  type AskedFor,
  Google,
  type GoogleNotAllowed,
  type GoogleSignInProblem,
} from "./google.ts";
import { connectedResult, leftOut } from "#google/connector.ts";
import { permissionsIn } from "#google/permissions.ts";
import { GoogleSetup } from "./google-setup.ts";
import { notAllowed, nowAllowed, permissionAsked } from "./permissions.ts";
import { plainPage } from "./plain-page.ts";

export const GoogleHandlers = HttpApiBuilder.group(
  MemberApi,
  "google",
  Effect.fn(function* (handlers) {
    const google = yield* Google;
    const setup = yield* GoogleSetup;
    const { send } = yield* Updates;

    return handlers
      .handle("status", () =>
        Effect.orDie(
          Effect.all({
            clientSaved: Effect.map(setup.client, Option.isSome),
            canSetUp: isOperator,
            accounts: google.accounts,
          }),
        ),
      )
      .handle("saveClient", ({ payload }) =>
        Effect.gen(function* () {
          if (!(yield* Effect.orDie(isOperator))) {
            return yield* new HttpApiError.Forbidden();
          }
          if (!payload.clientId.endsWith(".apps.googleusercontent.com")) {
            return yield* new HttpApiError.BadRequest();
          }
          yield* Effect.orDie(setup.saveClient(payload));
          yield* send({ type: "connections-changed" });
        }),
      );
  }),
);

const returnAddress = Effect.map(publicUrl, ({ origin }) => `${origin}/connections/google/finish`);

const askedFor = Effect.fnUntraced(function* (
  askId: string,
): Effect.fn.Return<AskedFor | undefined, never, SqlClient.SqlClient> {
  if (!Schema.is(Id)(askId)) {
    return undefined;
  }
  const ask = Option.getOrUndefined(yield* Effect.orDie(permissionAsked(askId)));

  return ask && { askId, account: ask.account, permission: ask.permission };
});

const notAllowedWords = (words: Words, { asked, problem }: GoogleNotAllowed) => {
  switch (problem.why) {
    case "not-allowed":
      return words.permissionCardNotAllowed;
    case "other-account":
      return words.googlePageOtherAccount({
        picked: problem.account ?? "",
        account: asked.account,
      });
    case "left-out":
      return words.googlePageLeftOut;
  }
};

const problemWords = (words: Words, problem: GoogleSignInProblem) => {
  switch (problem.why) {
    case "no-client":
      return words.googlePageNoClient;
    case "account-gone":
      return words.googlePageAccountGone({ account: problem.account });
    case "took-too-long":
      return words.googlePageTookTooLong;
    case "google-said":
      return words.googlePageGoogleSaid({ error: problem.error });
    case "code-refused":
      return words.googlePageCodeRefused;
    case "not-kept":
      return words.googlePageNotKept;
    case "no-account":
      return words.googlePageNoAccount;
  }
};

const connectedWords = (words: Words, account: string, without: ReturnType<typeof leftOut>) =>
  without.length > 1
    ? words.connectedWithoutBoth({ account })
    : without.includes("email")
      ? words.connectedWithoutEmail({ account })
      : without.includes("calendars")
        ? words.connectedWithoutCalendars({ account })
        : words.stepsConnectDone({ name: account });

const startSignIn = Effect.gen(function* () {
  const google = yield* Google;
  const words = yield* ownersWords;
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  const { searchParams } = new URL(url, "http://lumkin");
  const askId = searchParams.get("ask");
  const asked = askId === null ? undefined : yield* askedFor(askId);

  if (askId !== null && asked === undefined) {
    return plainPage(words.googlePageAnswered, 404);
  }

  const signingIn = {
    inApp: searchParams.has("app"),
    asked,
    again: searchParams.get("account") ?? undefined,
  };

  return yield* google.signIn(yield* returnAddress, signingIn).pipe(
    Effect.map(({ url }) => HttpServerResponse.redirect(url)),
    Effect.catchTag("GoogleSignInFailed", ({ problem }) =>
      Effect.succeed(
        plainPage(inTurn(words, words.googlePageNotStarted, problemWords(words, problem)), 400),
      ),
    ),
    Effect.orDie,
  );
});

const finishSignIn = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const google = yield* Google;
  const words = yield* ownersWords;
  const { send } = yield* Updates;
  const { wake } = yield* Wakeup;

  return yield* google.finish(new URL(request.url, "http://lumkin").searchParams).pipe(
    Effect.flatMap(({ account, asked }) =>
      Effect.gen(function* () {
        const scopes = yield* google.scopes(account);
        const without = leftOut(scopes);
        const waited =
          asked === undefined
            ? yield* connectedAsks(
                "google",
                { kind: "google", account, ...(without.length === 0 ? {} : { without }) },
                connectedResult(account, scopes),
              )
            : [];

        yield* send({ type: "connections-changed" });
        yield* nowAllowed("google", account, permissionsIn(scopes));
        if (waited.length > 0) {
          yield* wake;
          yield* Effect.forEach(waited, threadChanged, { discard: true });
        }

        return plainPage(
          asked === undefined
            ? words.googlePageConnected({
                connected: capital(connectedWords(words, account, without)),
              })
            : words.googlePageAllowed,
        );
      }),
    ),
    Effect.catchTag("GoogleNotAllowed", (error) =>
      Effect.as(
        notAllowed(error.asked.askId, error.problem),
        plainPage(inTurn(words, notAllowedWords(words, error), words.googlePageGoBack)),
      ),
    ),
    Effect.catchTag("GoogleSignInFailed", ({ problem }) =>
      Effect.as(
        Effect.logWarning(`Google sign-in didn't finish: ${problemWords(en, problem)}`),
        plainPage(
          inTurn(
            words,
            words.googlePageNotFinished,
            problemWords(words, problem),
            words.googlePageSignInAgain,
          ),
          400,
        ),
      ),
    ),
    Effect.orDie,
  );
});

export const GoogleRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/connections/google/start", startSignIn),
  HttpRouter.add("GET", "/connections/google/finish", finishSignIn),
);
