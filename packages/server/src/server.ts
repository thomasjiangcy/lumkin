import { ByteSize, Effect, Layer, Option, Redacted, Stream } from "effect";
import { HttpIncomingMessage, HttpRouter, HttpServerResponse, UrlParams } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { LumkinApi, TooLarge } from "@lumkin/api";
import { withoutFinishedSteps } from "@lumkin/api/steps.ts";
import { SessionCookie } from "@lumkin/api/login.ts";
import { AnthropicApiHandlers } from "#connections/anthropic-api-handlers.ts";
import { ChatGptHandlers } from "#connections/chatgpt-handlers.ts";
import { ClaudePlanHandlers } from "#connections/claude-plan-handlers.ts";
import { Control } from "#control/control.ts";
import { disconnect } from "#connections/disconnect.ts";
import { GoogleHandlers, GoogleRoutes } from "#connections/google-handlers.ts";
import { connections } from "#connections/list.ts";
import { ModelHandlers } from "#connections/model-handlers.ts";
import { OpenAiApiHandlers } from "#connections/openai-api-handlers.ts";
import { ParallelHandlers, ParallelRoutes } from "#connections/parallel-handlers.ts";
import { TelegramHandlers } from "#connections/telegram-handlers.ts";
import { Stops } from "#thread/stops.ts";
import { decline } from "#thread/answers.ts";
import { askById } from "#thread/asks.ts";
import { ownerId } from "#people.ts";
import {
  markRead,
  readEarlier,
  readMessage,
  readOutput,
  readThread,
  sendMessage,
  startThreadOn,
  threadNumber,
} from "#thread/threads.ts";
import { fillInFiles, findFile, UploadTooLarge, upload } from "#files/uploads.ts";
import { FileStore } from "#files/store.ts";
import { MachineRoutes } from "#machines/connect.ts";
import { MachineHandlers } from "#machines/handlers.ts";
import { InstallRoute } from "#machines/install.ts";
import { JoinCodes } from "#machines/join-codes.ts";
import { Challenges } from "#login/challenges.ts";
import { SameOrigin, SignedInWithSession } from "#login/middleware.ts";
import { publicUrl } from "#login/public-url.ts";
import { endSession, sessionCookieOptions } from "#login/sessions.ts";
import { register, registrationOptions } from "#login/setup.ts";
import { authenticationOptions, signIn } from "#login/sign-in.ts";
import { readSettings } from "./settings.ts";
import { Pages } from "./pages.ts";
import { Updates } from "./updates.ts";

const SystemHandlers = HttpApiBuilder.group(
  LumkinApi,
  "system",
  Effect.fn(function* (handlers) {
    const databases = [yield* SqlClient.SqlClient, yield* Control];

    const health = Effect.fn("system.health")(function* () {
      yield* Effect.forEach(databases, (sql) => sql`select count(*) from sqlite_schema`, {
        discard: true,
      }).pipe(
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
        register(url, payload.token, payload.response, payload.timeZone).pipe(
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
    const { endFor } = yield* Updates;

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
          Effect.map(Redacted.value),
          Effect.tap(endSession),
          Effect.flatMap(endFor),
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

const orNotFound = <A, E, R>(found: Effect.Effect<Option.Option<A>, E, R>) =>
  Effect.flatMap(
    found,
    Option.match({
      onNone: () => Effect.fail(new HttpApiError.NotFound()),
      onSome: Effect.succeed,
    }),
  );

const ThreadHandlers = HttpApiBuilder.group(LumkinApi, "threads", (handlers) =>
  handlers
    .handle("start", ({ payload }) =>
      startThreadOn(payload.parentEventId).pipe(
        Effect.map((id) => ({ id })),
        Effect.catchTag("NotAMessage", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
        Effect.orDie,
      ),
    )
    .handle("send", ({ params, headers, payload }) =>
      Effect.all([threadNumber(params.id), ownerId(), fillInFiles(payload.content)]).pipe(
        Effect.flatMap(([id, author, content]) =>
          sendMessage(id, author, content, headers["idempotency-key"]),
        ),
        Effect.catchTags({
          ThreadNotFound: () => Effect.fail(new HttpApiError.NotFound()),
          KeyUsedElsewhere: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
          FileNotFound: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
        }),
        Effect.orDie,
      ),
    )
    .handle("read", ({ params, query }) =>
      Effect.all([
        Effect.flatMap(threadNumber(params.id), (id) => readThread(id, query.after)),
        readSettings(),
      ]).pipe(
        Effect.map(([{ waiting, events, ...thread }, { "ui.show_steps": showSteps }]) => ({
          ...thread,
          showSteps,
          events: showSteps || query.after !== undefined ? events : withoutFinishedSteps(events),
          waiting: waiting.map(({ id, data, createdAt }) => ({
            id,
            content: data.content,
            createdAt,
          })),
        })),
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("earlier", ({ params, query }) =>
      Effect.flatMap(threadNumber(params.id), (id) => readEarlier(id, query.before)).pipe(
        Effect.map(({ events, earlier }) => ({
          events: query.showSteps ? events : withoutFinishedSteps(events),
          earlier,
        })),
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("message", ({ params }) =>
      Effect.flatMap(threadNumber(params.id), (id) => readMessage(id, params.eventId)).pipe(
        Effect.orDie,
        orNotFound,
      ),
    )
    .handle("output", ({ params }) =>
      Effect.flatMap(threadNumber(params.id), (id) => readOutput(id, params.eventId)).pipe(
        Effect.orDie,
        orNotFound,
      ),
    )
    .handle("markRead", ({ params, payload }) =>
      Effect.flatMap(threadNumber(params.id), (id) => markRead(id, payload.upTo)).pipe(
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("stop", ({ params }) =>
      Effect.gen(function* () {
        const id = yield* threadNumber(params.id);
        const { stop } = yield* Stops;

        yield* stop(id);
      }).pipe(Effect.orDie),
    )
    .handle("ask", ({ params }) =>
      Effect.gen(function* () {
        const found = yield* Effect.orDie(askById(params.id));

        if (Option.isNone(found)) {
          return yield* new HttpApiError.NotFound();
        }
        return found.value;
      }),
    )
    .handle("decline", ({ params }) =>
      Effect.flatMap(Effect.orDie(threadNumber(params.id)), (id) =>
        Effect.orDie(decline(id, params.toolCallId)),
      ).pipe(Effect.flatMap((declined) => (declined ? Effect.void : new HttpApiError.NotFound()))),
    ),
);

const UpdateHandlers = HttpApiBuilder.group(LumkinApi, "updates", (handlers) =>
  handlers.handle("listen", () =>
    Effect.map(
      Effect.flatMap(
        Effect.zip(Updates, HttpApiBuilder.securityDecode(SessionCookie)),
        ([{ listen }, session]) => listen(Redacted.value(session)),
      ),
      (sent) => Stream.concat(Stream.make({ type: "listening" as const }), sent),
    ),
  ),
);

const shownInPlace = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const FileHandlers = HttpApiBuilder.group(LumkinApi, "files", (handlers) =>
  handlers
    .handleRaw("upload", ({ request, headers }) =>
      upload(request.stream, headers["content-type"]).pipe(
        Effect.catch((error) =>
          error instanceof UploadTooLarge
            ? Effect.fail(new TooLarge({ maxBytes: error.maxBytes }))
            : Effect.die(error),
        ),
      ),
    )
    .handleRaw("download", ({ params, query }) =>
      Effect.gen(function* () {
        const found = yield* Effect.orDie(findFile(params.hash));

        if (Option.isNone(found)) {
          return yield* new HttpApiError.NotFound();
        }

        const { mediaType } = found.value;
        const store = yield* FileStore;
        const disposition = shownInPlace.has(mediaType) ? "inline" : "attachment";

        return HttpServerResponse.stream(Stream.orDie(store.get(params.hash)), {
          contentType: mediaType,
          headers: {
            "content-disposition":
              query.name === undefined
                ? disposition
                : `${disposition}; filename*=UTF-8''${encodeURIComponent(query.name)}`,
            "content-security-policy": "sandbox; default-src 'none'",
            "x-content-type-options": "nosniff",
            "cache-control": "private, max-age=31536000, immutable",
          },
        });
      }),
    ),
);

const SettingsHandlers = HttpApiBuilder.group(LumkinApi, "settings", (handlers) =>
  handlers.handle("read", () => Effect.orDie(readSettings())),
);

const ConnectionHandlers = HttpApiBuilder.group(LumkinApi, "connections", (handlers) =>
  handlers
    .handle("list", () => Effect.orDie(connections()))
    .handle("acceptDisconnect", ({ params }) =>
      Effect.flatMap(threadNumber(params.id), (id) => disconnect(id, params.toolCallId)).pipe(
        Effect.catchTag("GoogleUnreachable", () =>
          Effect.fail(new HttpApiError.ServiceUnavailable()),
        ),
        Effect.catchIf(
          (error) => error._tag !== "ServiceUnavailable",
          (error) => Effect.die(error),
        ),
        Effect.flatMap((gone) => (gone ? Effect.void : new HttpApiError.NotFound())),
      ),
    ),
);

const Routes = Layer.mergeAll(
  HttpApiBuilder.layer(LumkinApi).pipe(
    Layer.provide([
      SystemHandlers,
      SetupHandlers,
      SignInHandlers,
      ThreadHandlers,
      UpdateHandlers,
      FileHandlers,
      ConnectionHandlers,
      ModelHandlers,
      ClaudePlanHandlers,
      ChatGptHandlers,
      AnthropicApiHandlers,
      OpenAiApiHandlers,
      ParallelHandlers,
      TelegramHandlers,
      GoogleHandlers,
      MachineHandlers,
      SettingsHandlers,
    ]),
    Layer.provide(SignedInWithSession),
  ),
  Pages,
  GoogleRoutes,
  ParallelRoutes,
  MachineRoutes,
  InstallRoute,
  SameOrigin,
);

const EndUpdates = Layer.effectDiscard(
  Effect.flatMap(Updates, ({ end }) => Effect.addFinalizer(() => end)),
);

const RedactedQuery = Layer.succeed(UrlParams.CurrentRedactedNames, [
  ...UrlParams.CurrentRedactedNames.defaultValue(),
  "code",
  "state",
]);

const LimitedBodies = Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.mebibytes(1));

export const Server = EndUpdates.pipe(
  Layer.provideMerge(HttpRouter.serve(Routes).pipe(Layer.provide([RedactedQuery, LimitedBodies]))),
  Layer.provide([Challenges.layerMemory, JoinCodes.layerMemory]),
);
