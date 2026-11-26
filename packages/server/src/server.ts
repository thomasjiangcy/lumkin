import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";
import { SqlClient } from "effect/sql";

import { readConversation, sendMessage, startWith } from "#conversation/conversations.ts";
import { LumkinApi } from "./api.ts";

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
      Effect.orDie(startWith(payload.content, headers["idempotency-key"])),
    )
    .handle("send", ({ params, headers, payload }) =>
      sendMessage(params.id, payload.content, headers["idempotency-key"]).pipe(
        Effect.catchTags({
          ConversationNotFound: () => Effect.fail(new HttpApiError.NotFound()),
          KeyUsedElsewhere: () => Effect.fail(new HttpApiError.UnprocessableEntity()),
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

const Routes = HttpApiBuilder.layer(LumkinApi).pipe(
  Layer.provide([SystemHandlers, ConversationHandlers]),
);

export const Server = HttpRouter.serve(Routes);
