import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { readConversation, sendMessage, startWith } from "#conversation/conversations.ts";
import { fillInFiles, UploadTooLarge, upload } from "#files/uploads.ts";
import { LumkinApi, TooLarge } from "./api.ts";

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

const Routes = HttpApiBuilder.layer(LumkinApi).pipe(
  Layer.provide([SystemHandlers, ConversationHandlers, FileHandlers]),
);

export const Server = HttpRouter.serve(Routes);
