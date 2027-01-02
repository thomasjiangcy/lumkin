import { readSettings } from "#settings.ts";
import { Context, Effect, Layer, Option, Scope, Stream } from "effect";
import {
  type HttpServerError,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi, NoRoom, TooLarge } from "@lumkin/api";
import { withoutFinishedSteps } from "@lumkin/api/steps.ts";
import { readAppearance } from "#appearance/appearance.ts";
import { BrowserPages } from "#browser/pages.ts";
import { watchOver } from "#browser/watching.ts";
import { AnthropicApiHandlers } from "#connections/anthropic-api-handlers.ts";
import { ApplePushHandlers } from "#connections/apple-push-handlers.ts";
import { ChatGptHandlers } from "#connections/chatgpt-handlers.ts";
import { ClaudePlanHandlers } from "#connections/claude-plan-handlers.ts";
import { disconnect } from "#connections/disconnect.ts";
import { isOperator } from "#control/members.ts";
import { checkTranscription } from "#transcription/check.ts";
import { CloudflareHandlers } from "#connections/cloudflare-handlers.ts";
import { BackupHandlers } from "#connections/backup-handlers.ts";
import { FileStoreHandlers } from "#connections/file-store-handlers.ts";
import { LocalTranscriptionHandlers } from "#connections/local-transcription-handlers.ts";
import { GoogleHandlers, GoogleRoutes } from "#connections/google-handlers.ts";
import { pairedConnections } from "#connections/connectors.ts";
import { ModelHandlers } from "#connections/model-handlers.ts";
import { OpenAiApiHandlers } from "#connections/openai-api-handlers.ts";
import { CredentialsHandlers } from "#credentials/handlers.ts";
import { KernelHandlers } from "#connections/kernel-handlers.ts";
import { ParallelHandlers, ParallelRoutes } from "#connections/parallel-handlers.ts";
import { TelegramHandlers } from "#telegram/handlers.ts";
import { WhatsAppHandlers } from "#whatsapp/handlers.ts";
import { transcriptOfUnsent } from "#thread/recordings.ts";
import { downloadStepFile } from "#thread/step-file.ts";
import { stopThread } from "#thread/stops.ts";
import { allowShare } from "#sharing/allow.ts";
import { decline } from "#thread/answers.ts";
import { askById } from "#thread/asks.ts";
import { ownerId } from "#people.ts";
import {
  ensureExists,
  markRead,
  readEarlier,
  readMessage,
  readOutput,
  readThread,
  sendMessage,
  startThreadOn,
  threadIn,
} from "#thread/threads.ts";
import { download } from "#files/download.ts";
import { fillInFiles, upload } from "#files/uploads.ts";
import { HeldHandlers } from "#held/handlers.ts";
import { InviteHandlers } from "#invites.ts";
import { MachineHandlers } from "#machines/handlers.ts";
import { NookHandlers } from "#nooks/handlers.ts";
import { NotificationsHandlers } from "#notifications/handlers.ts";
import { ReleaseHandlers } from "#releases/handlers.ts";
import { OpensNooksAsMember, SignedInAsMember } from "#login/middleware.ts";
import { SignInsHandlers } from "#login/sign-ins-handlers.ts";
import { publicUrl } from "#login/public-url.ts";
import { updatesWhileSignedIn } from "#login/while-signed-in.ts";
import { WorkHandlers } from "#work/handlers.ts";
import { WorkRoutes } from "#work/routes.ts";

const orNotFound = <A, E, R>(found: Effect.Effect<Option.Option<A>, E, R>) =>
  Effect.flatMap(
    found,
    Option.match({
      onNone: () => Effect.fail(new HttpApiError.NotFound()),
      onSome: Effect.succeed,
    }),
  );

const browserIn = Effect.fnUntraced(function* (threadId: string) {
  const { watchable } = yield* BrowserPages;

  return Option.match(yield* watchable(threadId), {
    onNone: () => null,
    onSome: ({ address, taken }) => ({ address, taken }),
  });
});

const ThreadHandlers = HttpApiBuilder.group(MemberApi, "threads", (handlers) =>
  handlers
    .handle("start", ({ payload }) =>
      startThreadOn(payload.parentEventId).pipe(
        Effect.map((id) => ({ id })),
        Effect.catchTag("NotAMessage", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
        Effect.orDie,
      ),
    )
    .handle("send", ({ params, headers, payload }) =>
      Effect.all([threadIn(params.id), ownerId(), fillInFiles(payload.content)]).pipe(
        Effect.flatMap(([id, author, content]) =>
          sendMessage(id, author, content, { idempotencyKey: headers["idempotency-key"] }),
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
        Effect.flatMap(threadIn(params.id), (id) =>
          Effect.all([readThread(id, query.after), browserIn(id)]),
        ),
        readSettings(),
        readAppearance(),
      ]).pipe(
        Effect.map(
          ([
            [{ waiting, events, ...thread }, browser],
            { "ui.show_steps": showSteps, "locale.language": language },
            appearance,
          ]) => ({
            ...thread,
            browser,
            showSteps,
            language,
            appearance,
            events: showSteps || query.after !== undefined ? events : withoutFinishedSteps(events),
            waiting: waiting.map(({ id, data, createdAt }) => ({
              id,
              content: data.content,
              createdAt,
            })),
          }),
        ),
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("earlier", ({ params, query }) =>
      Effect.flatMap(threadIn(params.id), (id) => readEarlier(id, query.before)).pipe(
        Effect.map(({ events, ...rest }) => ({
          events: query.showSteps ? events : withoutFinishedSteps(events),
          ...rest,
        })),
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("message", ({ params }) =>
      Effect.flatMap(threadIn(params.id), (id) => readMessage(id, params.eventId)).pipe(
        Effect.orDie,
        orNotFound,
      ),
    )
    .handle("output", ({ params }) =>
      Effect.flatMap(threadIn(params.id), (id) => readOutput(id, params.eventId)).pipe(
        Effect.orDie,
        orNotFound,
      ),
    )
    .handleRaw("stepFile", ({ params }) =>
      Effect.flatMap(threadIn(params.id), (id) => downloadStepFile(id, params.eventId)).pipe(
        Effect.orDie,
        orNotFound,
      ),
    )
    .handleRaw("watchBrowser", ({ params }) =>
      Effect.gen(function* () {
        const { origin } = yield* publicUrl;
        const request = yield* HttpServerRequest.HttpServerRequest;

        if (request.headers["origin"] !== origin) {
          return HttpServerResponse.empty({ status: 403 });
        }
        const threadId = yield* threadIn(params.id);

        yield* ensureExists(threadId);
        yield* watchOver(yield* request.upgrade, threadId);

        return HttpServerResponse.empty();
      }).pipe(
        Effect.catchTag("ThreadNotFound", () =>
          Effect.succeed(HttpServerResponse.empty({ status: 404 })),
        ),
        Effect.orDie,
      ),
    )
    .handle("markRead", ({ params, payload }) =>
      Effect.flatMap(threadIn(params.id), (id) => markRead(id, payload.upTo)).pipe(
        Effect.catchTag("ThreadNotFound", () => Effect.fail(new HttpApiError.NotFound())),
        Effect.orDie,
      ),
    )
    .handle("stop", ({ params }) =>
      Effect.flatMap(threadIn(params.id), stopThread).pipe(Effect.asVoid, Effect.orDie),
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
      Effect.flatMap(Effect.orDie(threadIn(params.id)), (id) =>
        Effect.orDie(decline(id, params.toolCallId)),
      ).pipe(Effect.flatMap((declined) => (declined ? Effect.void : new HttpApiError.NotFound()))),
    )
    .handle("acceptShare", ({ params }) =>
      Effect.gen(function* () {
        const id = yield* Effect.orDie(threadIn(params.id));
        const outcome = yield* Effect.orDie(allowShare(id, params.toolCallId));

        if (outcome === "gone") {
          return yield* new HttpApiError.NotFound();
        }
        if (outcome === "failed") {
          return yield* new HttpApiError.UnprocessableEntity();
        }
      }),
    ),
);

const UpdateHandlers = HttpApiBuilder.group(MemberApi, "updates", (handlers) =>
  handlers.handle("listen", () =>
    Effect.map(updatesWhileSignedIn, (sent) =>
      Stream.concat(Stream.make({ type: "listening" as const }), sent),
    ),
  ),
);

const FileHandlers = HttpApiBuilder.group(MemberApi, "files", (handlers) =>
  handlers
    .handleRaw("upload", ({ request, headers }) =>
      upload(request.stream, headers["content-type"]).pipe(
        Effect.catchTags({
          UploadTooLarge: ({ maxBytes }) => Effect.fail(new TooLarge({ maxBytes })),
          FileError: (error) =>
            error.reason === "NoRoom"
              ? Effect.fail(new NoRoom())
              : error.reason === "Unavailable"
                ? Effect.fail(new HttpApiError.ServiceUnavailable())
                : Effect.die(error),
        }),
        Effect.catchIf(
          (error) =>
            error._tag !== "TooLarge" &&
            error._tag !== "NoRoom" &&
            error._tag !== "ServiceUnavailable",
          (error) => Effect.die(error),
        ),
      ),
    )
    .handleRaw("download", ({ params, query }) =>
      download({ ...params, ...query }, "private, max-age=31536000, immutable").pipe(
        Effect.orDie,
        orNotFound,
      ),
    )
    .handleRaw("transcribe", ({ request }) =>
      transcriptOfUnsent(request.stream).pipe(
        Effect.catchTags({
          UploadTooLarge: ({ maxBytes }) => Effect.fail(new TooLarge({ maxBytes })),
          DiskFull: () => Effect.fail(new NoRoom()),
        }),
        Effect.catchIf(
          (error) => error._tag !== "TooLarge" && error._tag !== "NoRoom",
          (error) => Effect.die(error),
        ),
      ),
    ),
);

const ConnectionHandlers = HttpApiBuilder.group(MemberApi, "connections", (handlers) =>
  handlers
    .handle("list", () => pairedConnections)
    .handle("acceptDisconnect", ({ params }) =>
      Effect.flatMap(threadIn(params.id), (id) => disconnect(id, params.toolCallId)).pipe(
        Effect.catchTag("Unreachable", () => Effect.fail(new HttpApiError.ServiceUnavailable())),
        Effect.catchIf(
          (error) => error._tag !== "ServiceUnavailable",
          (error) => Effect.die(error),
        ),
        Effect.flatMap((gone) => (gone ? Effect.void : new HttpApiError.NotFound())),
      ),
    )
    .handle("checkTranscription", () =>
      Effect.gen(function* () {
        if (!(yield* Effect.orDie(isOperator))) {
          return yield* new HttpApiError.Forbidden();
        }
        return yield* checkTranscription();
      }).pipe(
        Effect.catchTag("NotTranscribed", () => Effect.fail(new HttpApiError.ServiceUnavailable())),
      ),
    ),
);

const Routes = Layer.mergeAll(
  HttpApiBuilder.layer(MemberApi).pipe(
    Layer.provide([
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
      KernelHandlers,
      CredentialsHandlers,
      TelegramHandlers,
      WhatsAppHandlers,
      CloudflareHandlers,
      ApplePushHandlers,
      LocalTranscriptionHandlers,
      FileStoreHandlers,
      BackupHandlers,
      GoogleHandlers,
      MachineHandlers,
      InviteHandlers,
      SignInsHandlers,
      NotificationsHandlers,
      NookHandlers,
      WorkHandlers,
      HeldHandlers,
      ReleaseHandlers,
    ]),
    Layer.provide([SignedInAsMember, OpensNooksAsMember]),
  ),
  GoogleRoutes,
  ParallelRoutes,
  WorkRoutes,
);

type Needs = Exclude<
  HttpRouter.Request.Only<"Requires", Layer.Services<typeof Routes>>,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

export class MemberApp extends Context.Service<
  MemberApp,
  Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    HttpServerError.HttpServerError,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >
>()("lumkin/MemberApp") {
  static readonly layer = Layer.effect(
    MemberApp,
    Effect.gen(function* () {
      const app = yield* HttpRouter.toHttpEffect(Routes);
      const services = Context.omit(Scope.Scope)(yield* Effect.context<Needs | Scope.Scope>());

      return app.pipe(Effect.catchTag("ConfigError", Effect.die), Effect.provideContext(services));
    }),
  );
}
