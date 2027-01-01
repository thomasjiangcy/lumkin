import { ByteSize, Context, Effect, Layer, Option, Redacted } from "effect";
import { HttpIncomingMessage, HttpRouter, HttpServerResponse, UrlParams } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { ControlApi } from "@lumkin/api";
import { SessionCookie, VisitorCookie } from "@lumkin/api/login.ts";
import { backToAppOr } from "#connections/google-in-app.ts";
import { Control } from "#control/control.ts";
import { inviteWith } from "#control/invites.ts";
import { operatorId } from "#control/members.ts";
import { sharedWith } from "#control/shared-files.ts";
import { download } from "#files/download.ts";
import { isWaitingFor, joined } from "#invites.ts";
import { Challenges } from "#login/challenges.ts";
import { addDevice, addingOptions, connectApp, linkFor } from "#login/adding-devices.ts";
import { AppCodes } from "#login/app-codes.ts";
import { connectApprovedApp } from "#login/approved-apps.ts";
import { DeviceCodes } from "#login/device-codes.ts";
import { SameOrigin } from "#login/middleware.ts";
import { newSignIn } from "#login/signing-in.ts";
import { removePasskey } from "#login/removing-passkeys.ts";
import { publicUrl } from "#login/public-url.ts";
import { hashOf } from "#login/links.ts";
import { endSession, memberWith, sessionCookieOptions, signedIn } from "#login/sessions.ts";
import { LinkNotUsable, register, registrationOptions } from "#login/setup.ts";
import { authenticationOptions, memberSigningIn } from "#login/sign-in.ts";
import { InstallRoute } from "#machines/install.ts";
import { MachineRoute } from "#machines/connect.ts";
import { MemberApp } from "#member/app.ts";
import { Members, type Opened } from "#member/members.ts";
import { openedBy } from "#nooks/opening.ts";
import { visitCookieOptions, visitorWith, whoOpensNooks } from "#nooks/visitors.ts";
import { GoogleNotices } from "#google/notices.ts";
import { page, Pages } from "./pages.ts";
import { guessLanguage, guessTimeZone } from "./settings.ts";
import { Updates } from "./updates.ts";
import { browsersLanguage } from "#words.ts";

const SystemHandlers = HttpApiBuilder.group(
  ControlApi,
  "system",
  Effect.fn(function* (handlers) {
    const control = yield* Control;
    const { opened } = yield* Members;

    const health = Effect.fn("system.health")(function* () {
      const databases = [
        control,
        ...(yield* opened).map((lumkin) => Context.get(lumkin, SqlClient.SqlClient)),
      ];

      yield* Effect.forEach(databases, (sql) => sql`select count(*) from sqlite_schema`, {
        discard: true,
      }).pipe(
        Effect.tapCause((cause) => Effect.logError("Database check failed", cause)),
        Effect.mapError(() => new HttpApiError.ServiceUnavailable()),
      );

      return { status: "ok" } as const;
    }, Effect.scoped);

    return handlers.handle("health", health);
  }),
);

const SetupHandlers = HttpApiBuilder.group(
  ControlApi,
  "setup",
  Effect.fn(function* (handlers) {
    const url = yield* publicUrl;
    const { open } = yield* Members;

    const asOperator = <A, E>(effect: Effect.Effect<A, E, Opened>) =>
      Effect.gen(function* () {
        return yield* Effect.provideContext(effect, yield* open(yield* operatorId));
      }).pipe(Effect.scoped);

    const checkInvite = Effect.fnUntraced(function* (token: string) {
      const invite = yield* inviteWith(token);

      if (Option.isSome(invite) && !(yield* asOperator(isWaitingFor(invite.value)))) {
        return yield* new LinkNotUsable();
      }
    });

    return handlers
      .handle("options", ({ payload }) =>
        Effect.andThen(checkInvite(payload.token), registrationOptions(url, payload.token)).pipe(
          Effect.catchTag("LinkNotUsable", () => Effect.fail(new HttpApiError.Forbidden())),
          Effect.orDie,
        ),
      )
      .handle("register", ({ request, payload: { token, response, timeZone } }) =>
        Effect.gen(function* () {
          yield* checkInvite(token);
          const { memberId, invite, session } = yield* register(
            url,
            token,
            response,
            request.headers["user-agent"],
          );

          const member = yield* open(memberId);
          const language = browsersLanguage(request.headers);

          if (timeZone !== undefined) {
            yield* Effect.provideContext(guessTimeZone(timeZone), member);
          }
          if (language !== null) {
            yield* Effect.provideContext(guessLanguage(language), member);
          }
          if (Option.isSome(invite)) {
            yield* asOperator(joined(invite.value));
          }
          yield* HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions);
        }).pipe(
          Effect.scoped,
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
  ControlApi,
  "signIn",
  Effect.fn(function* (handlers) {
    const url = yield* publicUrl;
    const { open } = yield* Members;
    const appCodes = yield* AppCodes;

    return handlers
      .handle("options", () => authenticationOptions(url))
      .handle("signIn", ({ request, payload }) =>
        memberSigningIn(url, payload.response).pipe(
          Effect.flatMap(({ memberId, passkeyId }) =>
            newSignIn(memberId, request.headers["user-agent"], passkeyId),
          ),
          Effect.flatMap((session) =>
            HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions),
          ),
          Effect.catchTag("PasskeyNotVerified", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("deviceLink", ({ payload: { response, thread, toolCallId } }) =>
        linkFor(url, thread, toolCallId, response).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(new HttpApiError.NotFound()),
              onSome: Effect.succeed,
            }),
          ),
          Effect.catchTag("PasskeyNotVerified", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("connectIOS", ({ request, payload: { code } }) =>
        connectApp(code, request.headers["user-agent"]).pipe(
          Effect.map((session) => ({ session })),
          Effect.catchTag("LinkNotUsable", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("addingOptions", ({ payload: { code } }) =>
        addingOptions(url, code).pipe(
          Effect.catchTag("LinkNotUsable", () => Effect.fail(new HttpApiError.Forbidden())),
          Effect.orDie,
        ),
      )
      .handle("addDevice", ({ request, payload: { code, response } }) =>
        addDevice(url, code, response, request.headers["user-agent"]).pipe(
          Effect.flatMap((session) =>
            HttpApiBuilder.securitySetCookie(SessionCookie, session, sessionCookieOptions),
          ),
          Effect.catchTags({
            LinkNotUsable: () => Effect.fail(new HttpApiError.Forbidden()),
            PasskeyNotVerified: () => Effect.fail(new HttpApiError.BadRequest()),
          }),
          Effect.orDie,
        ),
      )
      .handle("removePasskey", ({ payload: { id, response } }) =>
        removePasskey(url, id, response).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(new HttpApiError.NotFound()),
              onSome: Effect.succeed,
            }),
          ),
          Effect.catchTag("PasskeyNotVerified", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("approveApp", ({ payload: { response, challenge } }) =>
        memberSigningIn(url, response).pipe(
          Effect.flatMap((signedIn) => appCodes.codeFor({ ...signedIn, challenge })),
          Effect.catchTag("PasskeyNotVerified", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("connectApp", ({ request, payload: { code, verifier } }) =>
        connectApprovedApp(code, verifier, request.headers["user-agent"]).pipe(
          Effect.map((session) => ({ session })),
          Effect.catchTag("LinkNotUsable", () => Effect.fail(new HttpApiError.BadRequest())),
          Effect.orDie,
        ),
      )
      .handle("signOut", () =>
        Effect.gen(function* () {
          const token = Redacted.value(yield* HttpApiBuilder.securityDecode(SessionCookie));
          const member = yield* memberWith(token);

          if (Option.isSome(member)) {
            yield* endSession(token);
            const { endFor, send } = Context.get(yield* open(member.value), Updates);

            yield* endFor(hashOf(token));
            yield* send({ type: "sign-ins-changed" });
          }
          yield* HttpApiBuilder.securitySetCookie(SessionCookie, "", {
            ...sessionCookieOptions,
            maxAge: 0,
          });
        }).pipe(Effect.scoped, Effect.uninterruptible, Effect.orDie),
      );
  }),
);

const TelegramVisitHandlers = HttpApiBuilder.group(ControlApi, "telegramVisits", (handlers) =>
  handlers.handle("start", ({ payload: { signed, nook } }) =>
    Effect.gen(function* () {
      const visitor = yield* visitorWith(signed);

      if (Option.isNone(visitor) || Option.isNone(yield* openedBy(nook, visitor.value))) {
        return yield* new HttpApiError.Forbidden();
      }
      yield* HttpApiBuilder.securitySetCookie(VisitorCookie, signed, visitCookieOptions);

      return { guest: visitor.value.type === "guest" };
    }).pipe(
      Effect.catchIf(
        (error) => error._tag !== "Forbidden",
        (error) => Effect.die(error),
      ),
    ),
  ),
);

const appOf = (id: string) =>
  Effect.gen(function* () {
    const { open } = yield* Members;

    return yield* Context.get(yield* open(id), MemberApp);
  });

const appOfWhoeverIsSignedIn = (otherwise: HttpServerResponse.HttpServerResponse) =>
  Effect.flatMap(
    signedIn,
    Option.match({ onNone: () => Effect.succeed(otherwise), onSome: appOf }),
  );

const signedOut = HttpServerResponse.empty({ status: 401 });

const toNook = Effect.gen(function* () {
  const visitor = yield* whoOpensNooks;

  if (Option.isNone(visitor)) {
    return signedOut;
  }
  const { id = "" } = yield* HttpRouter.params;
  const opened = yield* Effect.orDie(openedBy(id, visitor.value));

  return Option.isNone(opened)
    ? HttpServerResponse.empty({ status: 404 })
    : yield* appOf(opened.value.lumkin);
});

const orSignIn = appOfWhoeverIsSignedIn(HttpServerResponse.redirect("/sign-in"));

const ToMembers = Layer.mergeAll(
  HttpRouter.add("GET", "/connections/google/start", orSignIn),
  HttpRouter.add("GET", "/connections/google/finish", backToAppOr(orSignIn)),
  HttpRouter.add("GET", "/connections/parallel/start", orSignIn),
  HttpRouter.add("*", "/api/nooks/:id", toNook),
  HttpRouter.add("*", "/api/nooks/:id/*", toNook),
  HttpRouter.add("*", "/*", appOfWhoeverIsSignedIn(signedOut)),
);

const expired = Effect.map(page, HttpServerResponse.setStatus(404));

const SharedFiles = HttpRouter.add(
  "GET",
  "/shared/:token",
  Effect.gen(function* () {
    const { token = "" } = yield* HttpRouter.params;
    const shared = yield* sharedWith(token);

    if (Option.isNone(shared)) {
      return yield* expired;
    }
    const { open } = yield* Members;
    const { memberId, hash, name } = shared.value;
    const found = yield* download({ hash, name: name ?? undefined }, "private, no-store").pipe(
      Effect.provideContext(yield* open(memberId)),
    );

    return Option.isSome(found) ? found.value : yield* expired;
  }).pipe(Effect.orDie),
  { redactedParams: ["token"] },
);

const Routes = Layer.mergeAll(
  HttpApiBuilder.layer(ControlApi).pipe(
    Layer.provide([SystemHandlers, SetupHandlers, SignInHandlers, TelegramVisitHandlers]),
  ),
  Pages,
  SharedFiles,
  InstallRoute,
  MachineRoute,
  GoogleNotices,
  ToMembers,
  SameOrigin,
);

const EndUpdates = Layer.effectDiscard(
  Effect.flatMap(Members, ({ opened }) =>
    Effect.addFinalizer(() =>
      Effect.flatMap(
        opened,
        Effect.forEach((lumkin) => Context.get(lumkin, Updates).end, { discard: true }),
      ).pipe(Effect.scoped),
    ),
  ),
);

const RedactedQuery = Layer.succeed(UrlParams.CurrentRedactedNames, [
  ...UrlParams.CurrentRedactedNames.defaultValue(),
  "code",
  "state",
]);

const LimitedBodies = Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.mebibytes(1));

export const Server = EndUpdates.pipe(
  Layer.provideMerge(HttpRouter.serve(Routes).pipe(Layer.provide([RedactedQuery, LimitedBodies]))),
  Layer.provide([Challenges.layerMemory, AppCodes.layerMemory, DeviceCodes.layerMemory]),
);
