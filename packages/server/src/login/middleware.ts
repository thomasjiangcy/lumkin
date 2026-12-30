import { Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiError } from "effect/http-api";

import { OpensNooks, SignedIn } from "@lumkin/api/login.ts";
import { Member } from "#member/member.ts";
import { openedBy, type Opening } from "#nooks/opening.ts";
import { visitorWith } from "#telegram/visits.ts";
import { publicUrl } from "./public-url.ts";
import { memberWith } from "./sessions.ts";

const ifMember = <E, R>(
  memberBy: (credential: string, nook: string) => Effect.Effect<Option.Option<string>, E, R>,
) =>
  Effect.gen(function* () {
    const services = yield* Effect.context<R>();
    const { id } = yield* Member;

    return <A, E2, R2>(
      httpEffect: Effect.Effect<A, E2, R2>,
      { credential }: { readonly credential: Redacted.Redacted<string> },
    ) =>
      Effect.flatMap(HttpRouter.params, ({ id: nook = "" }) =>
        memberBy(Redacted.value(credential), nook),
      ).pipe(
        Effect.provideContext(services),
        Effect.orDie,
        Effect.flatMap((member): Effect.Effect<A, E2 | HttpApiError.Unauthorized, R2> =>
          Option.contains(member, id) ? httpEffect : Effect.fail(new HttpApiError.Unauthorized()),
        ),
      );
  });

export const SignedInAsMember = Layer.effect(
  SignedIn,
  Effect.all({ session: ifMember(memberWith) }),
);

const lumkinOpenedWith = Effect.fnUntraced(function* (signed: string, nook: string) {
  const visitor = yield* visitorWith(signed);
  const opened = Option.isNone(visitor)
    ? Option.none<Opening>()
    : yield* openedBy(nook, visitor.value);

  return Option.map(opened, ({ lumkin }) => lumkin);
});

export const OpensNooksAsMember = Layer.effect(
  OpensNooks,
  Effect.all({ session: ifMember(memberWith), telegram: ifMember(lumkinOpenedWith) }),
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
