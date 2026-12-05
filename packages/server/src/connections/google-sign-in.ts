import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { SessionCookie } from "@lumkin/api/login.ts";
import { publicUrl } from "#login/public-url.ts";
import { isSession } from "#login/sessions.ts";
import { connectedAsks } from "#thread/asks.ts";
import { threadChanged } from "#thread/events.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { Google } from "./google.ts";

const signedIn = Effect.gen(function* () {
  const token = (yield* HttpServerRequest.HttpServerRequest).cookies[SessionCookie.key];

  return token !== undefined && (yield* isSession(token).pipe(Effect.orDie));
});

/** Where Google sends the owner back to, which their client has to list. */
const returnAddress = Effect.map(publicUrl, ({ origin }) => `${origin}/connections/google/finish`);

/** Sends the owner to sign in to a Google account, in a tab of its own. */
const start = Effect.gen(function* () {
  if (!(yield* signedIn)) {
    return HttpServerResponse.redirect("/sign-in");
  }

  const google = yield* Google;

  return yield* google.signIn(yield* returnAddress).pipe(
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

/** Keeps the account Google signed in, and answers the calls waiting for one. */
const finish = Effect.gen(function* () {
  if (!(yield* signedIn)) {
    return HttpServerResponse.redirect("/sign-in");
  }

  const request = yield* HttpServerRequest.HttpServerRequest;
  const google = yield* Google;
  const { send } = yield* Updates;
  const { wake } = yield* Wakeup;

  return yield* google.finish(new URL(request.url, "http://lumkin").searchParams).pipe(
    Effect.flatMap((account) =>
      Effect.gen(function* () {
        const waited = yield* connectedAsks("google", account);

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

export const GoogleSignIn = Layer.mergeAll(
  HttpRouter.add("GET", "/connections/google/start", start),
  HttpRouter.add("GET", "/connections/google/finish", finish),
);
