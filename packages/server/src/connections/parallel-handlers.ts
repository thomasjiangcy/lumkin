import { Effect, Option } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { LumkinApi } from "@lumkin/api";
import { publicUrl } from "#login/public-url.ts";
import { signedIn } from "#login/sessions.ts";
import { Search } from "#search/search.ts";
import { searchConnected, useFreeSearch } from "#thread/answers.ts";
import { Wakeup } from "#thread/wakeup.ts";
import { Updates } from "#updates.ts";
import { Parallel } from "./parallel.ts";

export const ParallelHandlers = HttpApiBuilder.group(
  LumkinApi,
  "parallel",
  Effect.fn(function* (handlers) {
    const parallel = yield* Parallel;
    const search = yield* Search;

    return handlers
      .handle("status", () =>
        Effect.map(Effect.orDie(parallel.free), (free) => ({
          ranOut: Option.exists(free, ({ ranOut }) => ranOut),
        })),
      )
      .handle("connect", ({ payload }) =>
        Effect.gen(function* () {
          yield* search.checkParallel(payload.key).pipe(
            Effect.catchTags({
              NoKey: () => Effect.fail(new HttpApiError.BadRequest()),
              SearchFailed: ({ message }) =>
                Effect.andThen(
                  Effect.logWarning(`Couldn't check the Parallel key: ${message}`),
                  Effect.fail(new HttpApiError.ServiceUnavailable()),
                ),
            }),
          );
          yield* Effect.orDie(parallel.connect(payload.key));

          yield* Effect.orDie(searchConnected());
        }),
      )
      .handle("useFree", () => Effect.orDie(useFreeSearch()));
  }),
);

const startSignIn = Effect.gen(function* () {
  if (!(yield* signedIn)) {
    return HttpServerResponse.redirect("/sign-in");
  }

  const parallel = yield* Parallel;
  const { origin } = yield* publicUrl;
  const context = yield* Effect.context<SqlClient.SqlClient | Updates | Wakeup>();

  return yield* parallel
    .signIn(origin, searchConnected().pipe(Effect.provide(context), Effect.orDie))
    .pipe(
      Effect.map(({ url }) => HttpServerResponse.redirect(url)),
      Effect.catchTag("ParallelSignInFailed", ({ reason }) =>
        Effect.as(
          Effect.logWarning(`Couldn't start signing in to Parallel: ${reason}`),
          HttpServerResponse.text(
            `Parallel didn't start signing in: ${reason}. Go back to Lumkin and try again in a moment.`,
            { status: 502 },
          ),
        ),
      ),
      Effect.orDie,
    );
});

export const ParallelRoutes = HttpRouter.add("GET", "/connections/parallel/start", startSignIn);
