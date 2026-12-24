import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { isOperator } from "#control/members.ts";
import { publicUrl } from "#login/public-url.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { Google } from "./google.ts";
import { connectedResult } from "#google/connector.ts";
import { GoogleSetup } from "./google-setup.ts";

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

const startSignIn = Effect.gen(function* () {
  const google = yield* Google;
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  const inApp = new URL(url, "http://lumkin").searchParams.has("app");

  return yield* google.signIn(yield* returnAddress, inApp).pipe(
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
    Effect.flatMap((account) =>
      Effect.gen(function* () {
        const waited = yield* connectedAsks(
          "google",
          { kind: "google", account },
          connectedResult(account, yield* google.scopes(account)),
        );

        yield* send({ type: "connections-changed" });
        if (waited.length > 0) {
          yield* wake;
          yield* Effect.forEach(waited, threadChanged, { discard: true });
        }

        return HttpServerResponse.text(
          `Connected ${account}. You can close this tab and go back to Lumkin.`,
        );
      }),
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
