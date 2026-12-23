import { Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";

import { SignedIn } from "@lumkin/api/login.ts";
import { Control } from "#control/control.ts";
import { Member } from "#member/member.ts";
import { publicUrl } from "./public-url.ts";
import { memberWith } from "./sessions.ts";

export const SignedInAsMember = Layer.effect(
  SignedIn,
  Effect.gen(function* () {
    const control = yield* Control;
    const { id } = yield* Member;

    return {
      session: Effect.fn(function* (httpEffect, { credential }) {
        const member = yield* memberWith(Redacted.value(credential)).pipe(
          Effect.provideService(Control, control),
          Effect.orDie,
        );

        if (!Option.contains(member, id)) {
          return yield* new HttpApiError.Unauthorized();
        }

        return yield* httpEffect;
      }),
    };
  }),
);

const webhooks = "/api/webhooks/";

export const SameOrigin = HttpRouter.middleware(
  Effect.gen(function* () {
    const { origin } = yield* publicUrl;

    return (httpEffect) =>
      Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
        request.method === "GET" ||
        request.method === "HEAD" ||
        request.headers["origin"] === origin ||
        request.url.startsWith(webhooks)
          ? httpEffect
          : Effect.succeed(HttpServerResponse.empty({ status: 403 })),
      );
  }),
  { global: true },
);
