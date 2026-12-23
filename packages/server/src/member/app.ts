import { Context, Effect, Layer, Option, Scope, Stream } from "effect";
import {
  type HttpServerError,
  HttpRouter,
  type HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi, NoRoom, TooLarge } from "@lumkin/api";
import { withoutFinishedSteps } from "@lumkin/api/steps.ts";
import { AnthropicApiHandlers } from "#connections/anthropic-api-handlers.ts";
import { ChatGptHandlers } from "#connections/chatgpt-handlers.ts";
import { ClaudePlanHandlers } from "#connections/claude-plan-handlers.ts";
import { disconnect } from "#connections/disconnect.ts";
import { isOperator } from "#control/members.ts";
import { checkTranscription } from "#transcription/check.ts";
import { CloudflareHandlers } from "#connections/cloudflare-handlers.ts";
import { FileStoreHandlers } from "#connections/file-store-handlers.ts";
import { LocalTranscriptionHandlers } from "#connections/local-transcription-handlers.ts";
import { GoogleHandlers, GoogleRoutes } from "#connections/google-handlers.ts";
import { connections } from "#connections/list.ts";
import { ModelHandlers } from "#connections/model-handlers.ts";
import { OpenAiApiHandlers } from "#connections/openai-api-handlers.ts";
import { ParallelHandlers, ParallelRoutes } from "#connections/parallel-handlers.ts";
import { TelegramHandlers } from "#connections/telegram-handlers.ts";
import { stopThread } from "#thread/stops.ts";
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
  threadIn,
} from "#thread/threads.ts";
import { fillInFiles, findFile, upload } from "#files/uploads.ts";
import { FileStore } from "#files/store.ts";
import { InviteHandlers } from "#invites.ts";
import { MachineHandlers } from "#machines/handlers.ts";
import { SignedInAsMember } from "#login/middleware.ts";
import { SignInsHandlers } from "#login/sign-ins-handlers.ts";
import { updatesWhileSignedIn } from "#login/while-signed-in.ts";
import { readSettings } from "#settings.ts";

const orNotFound = <A, E, R>(found: Effect.Effect<Option.Option<A>, E, R>) =>
  Effect.flatMap(
    found,
    Option.match({
      onNone: () => Effect.fail(new HttpApiError.NotFound()),
      onSome: Effect.succeed,
    }),
  );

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
        Effect.flatMap(threadIn(params.id), (id) => readThread(id, query.after)),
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
      Effect.flatMap(threadIn(params.id), (id) => readEarlier(id, query.before)).pipe(
        Effect.map(({ events, earlier }) => ({
          events: query.showSteps ? events : withoutFinishedSteps(events),
          earlier,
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
    ),
);

const UpdateHandlers = HttpApiBuilder.group(MemberApi, "updates", (handlers) =>
  handlers.handle("listen", () =>
    Effect.map(updatesWhileSignedIn, (sent) =>
      Stream.concat(Stream.make({ type: "listening" as const }), sent),
    ),
  ),
);

const shownInPlace = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

const partOf = (range: string | undefined, size: number) => {
  const [, from = "", to = ""] = /^bytes=(\d*)-(\d*)$/.exec(range ?? "") ?? [];
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from);
  const end = from === "" || to === "" ? size - 1 : Math.min(Number(to), size - 1);

  return (from === "" && to === "") || start > end ? undefined : { start, end };
};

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
    .handleRaw("download", ({ params, query, request }) =>
      Effect.gen(function* () {
        const found = yield* Effect.orDie(findFile(params.hash));

        if (Option.isNone(found)) {
          return yield* new HttpApiError.NotFound();
        }

        const { mediaType, size } = found.value;
        const part = partOf(request.headers.range, size);
        const store = yield* FileStore;
        const disposition = shownInPlace.has(mediaType) ? "inline" : "attachment";

        const contents = store.get(
          params.hash,
          part && { offset: part.start, bytesToRead: part.end - part.start + 1 },
        );

        return HttpServerResponse.stream(Stream.orDie(contents), {
          status: part === undefined ? 200 : 206,
          contentType: mediaType,
          contentLength: part === undefined ? size : part.end - part.start + 1,
          headers: {
            "accept-ranges": "bytes",
            ...(part && { "content-range": `bytes ${part.start}-${part.end}/${size}` }),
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

const SettingsHandlers = HttpApiBuilder.group(MemberApi, "settings", (handlers) =>
  handlers.handle("read", () => Effect.orDie(readSettings())),
);

const ConnectionHandlers = HttpApiBuilder.group(MemberApi, "connections", (handlers) =>
  handlers
    .handle("list", () => Effect.orDie(connections()))
    .handle("acceptDisconnect", ({ params }) =>
      Effect.flatMap(threadIn(params.id), (id) => disconnect(id, params.toolCallId)).pipe(
        Effect.catchTag("GoogleUnreachable", () =>
          Effect.fail(new HttpApiError.ServiceUnavailable()),
        ),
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
      TelegramHandlers,
      CloudflareHandlers,
      LocalTranscriptionHandlers,
      FileStoreHandlers,
      GoogleHandlers,
      MachineHandlers,
      InviteHandlers,
      SettingsHandlers,
      SignInsHandlers,
    ]),
    Layer.provide(SignedInAsMember),
  ),
  GoogleRoutes,
  ParallelRoutes,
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
