import { Effect, Layer, Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { SignedIn } from "@lumkin/api/login.ts";
import { publicUrl } from "./public-url.ts";
import { isSession } from "./sessions.ts";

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
