import { Effect, Layer } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

import { ownerMember } from "#control/member-folder.ts";
import { newSession } from "#login/sessions.ts";

const sending = <E, R>(headers: Effect.Effect<Record<string, string>, E, R>) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;

      return HttpClient.mapRequest(client, HttpClientRequest.setHeaders(yield* headers));
    }),
  );

export const FromLumkinPages = sending(Effect.succeed({ origin: "http://localhost" }));

export const SignedInAsOwner = sending(
  Effect.map(Effect.flatMap(ownerMember, newSession), (token) => ({
    origin: "http://localhost",
    cookie: `__Host-lumkin_session=${token}`,
  })),
);
