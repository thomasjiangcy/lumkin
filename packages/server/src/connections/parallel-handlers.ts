import { Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { MemberApi } from "@lumkin/api";
import { publicUrl } from "#login/public-url.ts";
import { connectedResult } from "#parallel/search.ts";
import { nowConnected } from "#thread/answers.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { ownersWords } from "#words.ts";
import { Parallel } from "./parallel.ts";
import { plainPage } from "./plain-page.ts";

const searchConnected = nowConnected({ kind: "search" }, connectedResult);

export const ParallelHandlers = HttpApiBuilder.group(
  MemberApi,
  "parallel",
  Effect.fn(function* (handlers) {
    const parallel = yield* Parallel;

    return handlers.handle("connect", ({ payload }) =>
      Effect.gen(function* () {
        yield* parallel.check(payload.key).pipe(
          Effect.catchTags({
            KeyRefused: () => Effect.fail(new HttpApiError.BadRequest()),
            SearchFailed: ({ message }) =>
              Effect.andThen(
                Effect.logWarning(`Couldn't check the Parallel key: ${message}`),
                Effect.fail(new HttpApiError.ServiceUnavailable()),
              ),
          }),
        );
        yield* Effect.orDie(parallel.connect(payload.key));

        yield* Effect.orDie(searchConnected);
      }),
    );
  }),
);

const startSignIn = Effect.gen(function* () {
  const parallel = yield* Parallel;
  const words = yield* ownersWords;
  const { origin } = yield* publicUrl;
  const context = yield* Effect.context<SqlClient.SqlClient | Updates | Wakeup>();

  return yield* parallel
    .signIn(origin, searchConnected.pipe(Effect.provide(context), Effect.orDie))
    .pipe(
      Effect.map(({ url }) => HttpServerResponse.redirect(url)),
      Effect.catchTag("ParallelSignInFailed", ({ reason }) =>
        Effect.as(
          Effect.logWarning(`Couldn't start signing in to Parallel: ${reason}`),
          plainPage(words.searchPageNotStarted({ service: words.servicesSearch }), 502),
        ),
      ),
      Effect.orDie,
    );
});

export const ParallelRoutes = HttpRouter.add("GET", "/connections/parallel/start", startSignIn);
