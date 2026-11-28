import { Effect, Layer, Redacted } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { LumkinApi, TooLarge } from "@lumkin/api";
import { SessionCookie } from "@lumkin/api/login.ts";
import { readConversation, sendMessage, startWith } from "#conversation/conversations.ts";
import { fillInFiles, UploadTooLarge, upload } from "#files/uploads.ts";
import { inMemory as Challenges } from "#login/challenges.ts";
import { SameOrigin, SignedInWithSession } from "#login/middleware.ts";
import { signInPage } from "#login/pages.ts";
import { publicUrl } from "#login/public-url.ts";
import { endSession, sessionCookieOptions } from "#login/sessions.ts";
import { register, registrationOptions } from "#login/setup.ts";
import { authenticationOptions, signIn } from "#login/sign-in.ts";
import { Pages } from "./pages.ts";

const SystemHandlers = HttpApiBuilder.group(
  LumkinApi,
  "system",
  Effect.fn(function* (handlers) {
    const sql = yield* SqlClient.SqlClient;

    const health = Effect.fn("system.health")(function* () {
      yield* sql`select count(*) from sqlite_schema`.pipe(
        Effect.tapCause((cause) => Effect.logError("Database check failed", cause)),
        Effect.mapError(() => new HttpApiError.ServiceUnavailable()),
      );

      return { status: "ok" } as const;
    });

    return handlers.handle("health", health);
  }),
);

const SetupHandlers = HttpApiBuilder.group(
  LumkinApi,
  "setup",
  Effect.fn(function* (handlers) {
    const url = yield* publicUrl;

    return handlers
      .handle("options", ({ payload }) =>
        registrationOptions(url, payload.token).pipe(
          Effect.catchTag("LinkNotUsable", () => Effect.fail(new HttpApiError.Forbidden())),
          Effect.orDie,
        ),
      )
      .handle("register", ({ payload }) =>
        register(url, payload.token, payload.response).pipe(
          Effect.flatMap((session) =>
            HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions),
          ),
          Effect.catchTags({
            LinkNotUsable: () => Effect.fail(new HttpApiError.Forbidden()),
            PasskeyNotVerified: () => Effect.fail(new HttpApiError.BadRequest()),
          }),
          Effect.orDie,
        ),
      );
  }),
);

const SignInHandlers = HttpApiBuilder.group(
  LumkinApi,
  "signIn",
  Effect.fn(function* (handlers) {
    const url = yield* publicUrl;

    return handlers
      .handle("options", () => authenticationOptions(url))
      .handle("signIn", ({ payload }) =>
        signIn(url, payload.response).pipe(
          Effect.flatMap((session) =>
            HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions),
          ),
          Effect.catchTag("PasskeyNotVerified", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("signOut", () =>
        HttpApiBuilder.securityDecode(SessionCookie).pipe(
          Effect.flatMap((session) => endSession(Redacted.value(session))),
          Effect.andThen(
            HttpApiBuilder.securitySetCookie(SessionCookie, "", {
              ...sessionCookieOptions,
              maxAge: 0,
            }),
          ),
          Effect.orDie,
        ),
      );
  }),
);

const ConversationHandlers = HttpApiBuilder.group(LumkinApi, "conversations", (handlers) =>
  handlers
    .handle("start", ({ headers, payload }) =>
      fillInFiles(payload.content).pipe(
        Effect.flatMap((content) => startWith(content, headers["idempotency-key"])),
        Effect.catchTag("FileNotFound", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
        Effect.orDie,
      ),
    )
    .handle("send", ({ params, headers, payload }) =>
      fillInFiles(payload.content).pipe(
        Effect.flatMap((content) => sendMessage(params.id, content, headers["idempotency-key"])),
        Effect.catchTags({
          ConversationNotFound: () => Effect.fail(new HttpApiError.NotFound()),
          KeyUsedElsewhere: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
          FileNotFound: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
        }),
        Effect.orDie,
      ),
    )
    .handle("read", ({ params }) =>
      Effect.map(readConversation(params.id), ({ events, waiting }) => ({
        events,
        waiting: waiting.map(({ id, data, createdAt }) => ({
          id,
          content: data.content,
          createdAt,
        })),
      })).pipe(
        Effect.catchTag("ConversationNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    ),
);

const FileHandlers = HttpApiBuilder.group(LumkinApi, "files", (handlers) =>
  // Raw, so that the body is read as it arrives rather than all at once.
  handlers.handleRaw("upload", ({ request, headers }) =>
    upload(request.stream, headers["content-type"]).pipe(
      Effect.catch((error) =>
        error instanceof UploadTooLarge
          ? Effect.fail(new TooLarge({ maxBytes: error.maxBytes }))
          : Effect.die(error),
      ),
    ),
  ),
);

const Routes = Layer.mergeAll(
  HttpApiBuilder.layer(LumkinApi).pipe(
    Layer.provide([
      SystemHandlers,
      SetupHandlers,
      SignInHandlers,
      ConversationHandlers,
      FileHandlers,
    ]),
    Layer.provide(SignedInWithSession),
  ),
  // Pages, not part of the API.
  Pages,
  HttpRouter.add("GET", "/sign-in", signInPage),
  SameOrigin,
);

export const Server = HttpRouter.serve(Routes).pipe(Layer.provide(Challenges));
