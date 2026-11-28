import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { SignedIn } from "@lumkin/api";
import { publicUrl } from "./public-url.ts";
import { isSession } from "./sessions.ts";

/** Lets a request through only with the cookie of a session that hasn't expired or ended. */
export const SignedInWithSession = Layer.effect(
  SignedIn,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return {
      session: Effect.fn(function* (httpEffect, { credential }) {
        const signedIn = yield* isSession(Redacted.value(credential)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orDie,
        );

        if (!signedIn) {
          return yield* new HttpApiError.Unauthorized();
        }

        return yield* httpEffect;
      }),
    };
  }),
);

/**
 * Refuses requests that change things unless they come from Lumkin's own pages. Browsers send
 * `Origin` with them, so another site can't use the owner's session.
 */
export const SameOrigin = HttpRouter.middleware(
  Effect.gen(function* () {
    const { origin } = yield* publicUrl;

    return (httpEffect) =>
      Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
        request.method === "GET" ||
        request.method === "HEAD" ||
        request.headers["origin"] === origin
          ? httpEffect
          : Effect.succeed(HttpServerResponse.empty({ status: 403 })),
      );
  }),
  { global: true },
);
