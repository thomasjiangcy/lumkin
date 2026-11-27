import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { newSession } from "#login/sessions.ts";

const sending = <E, R>(headers: Effect.Effect<Record<string, string>, E, R>) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;

      return HttpClient.mapRequest(client, HttpClientRequest.setHeaders(yield* headers));
    }),
  );

/** Requests carry the `Origin` a browser sends from Lumkin's own pages, at `http://localhost`. */
export const FromLumkinPages = sending(Effect.succeed({ origin: "http://localhost" }));

/** Requests also carry the cookie of a new session, as from a browser signed in as the owner. */
export const SignedInAsOwner = sending(
  Effect.map(newSession(), (token) => ({
    origin: "http://localhost",
    cookie: `__Host-lumkin_session=${token}`,
  })),
);
