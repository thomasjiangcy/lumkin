import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import type { SqlClient } from "effect/sql";

import { MemberApi } from "@lumkin/api";
import { Id } from "@lumkin/api/ids.ts";
import { isOperator } from "#control/members.ts";
import { publicUrl } from "#login/public-url.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { type AskedFor, Google, type GoogleNotAllowed } from "./google.ts";
import { connectedResult, leftOut } from "#google/connector.ts";
import { permissionsIn } from "#google/permissions.ts";
import { GoogleSetup } from "./google-setup.ts";
import { notAllowed, nowAllowed, permissionAsked } from "./permissions.ts";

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

const notAllowedWords = ({ asked, problem }: GoogleNotAllowed) => {
  switch (problem.why) {
    case "not-allowed":
      return "Google says you didn't allow it.";
    case "other-account":
      return `You picked ${problem.account}, and Lumkin asked about ${asked.account}.`;
    case "left-out":
      return "Google left out something Lumkin could already do, so nothing changed.";
  }
};

const startSignIn = Effect.gen(function* () {
  const google = yield* Google;
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  const { searchParams } = new URL(url, "http://lumkin");
  const askId = searchParams.get("ask");
  const asked = askId === null ? undefined : yield* askedFor(askId);

  if (askId !== null && asked === undefined) {
    return HttpServerResponse.text(
      "This was already answered. You can close this tab and go back to Lumkin.",
      { status: 404 },
    );
  }

  return yield* google.signIn(yield* returnAddress, searchParams.has("app"), asked).pipe(
    Effect.map(({ url }) => HttpServerResponse.redirect(url)),
    Effect.catchTag("GoogleSignInFailed", ({ reason }) =>
      Effect.succeed(
        HttpServerResponse.text(`Lumkin can't sign in to Google yet: ${reason}.`, {
          status: 400,
        }),
      ),
    ),
    Effect.orDie,
  );
});

const finishSignIn = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const google = yield* Google;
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

        return HttpServerResponse.text(
          asked === undefined
            ? `Connected ${[account, ...without.map((each) => `without ${each}`)].join(", ")}. You can close this tab and go back to Lumkin.`
            : "Allowed. You can close this tab and go back to Lumkin.",
        );
      }),
    ),
    Effect.catchTag("GoogleNotAllowed", (error) =>
      Effect.as(
        notAllowed(error.asked.askId, error.problem),
        HttpServerResponse.text(`${notAllowedWords(error)} Go back to Lumkin to try again.`),
      ),
    ),
    Effect.catchTag("GoogleSignInFailed", ({ reason }) =>
      Effect.as(
        Effect.logWarning(`Google sign-in didn't finish: ${reason}`),
        HttpServerResponse.text(
          `Google didn't finish signing in: ${reason}. Go back to Lumkin and sign in again.`,
          { status: 400 },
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
