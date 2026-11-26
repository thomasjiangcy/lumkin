import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";

import { Content, PlainEvent, Text } from "#conversation/events.ts";
import { IdempotencyKey } from "#conversation/idempotency-keys.ts";

export const Health = Schema.Struct({
  status: Schema.Literal("ok"),
});

const SystemGroup = HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/health", {
    success: Health,
    error: HttpApiError.ServiceUnavailable,
  }),
);

/** What someone writes. Only text for now. */
const Message = Schema.Struct({
  content: Schema.Array(Text).check(Schema.isMinLength(1)),
});

const conversation = { id: Schema.NumberFromString.check(Schema.isInt()) };

/** Sent again with the same key, a message is added once, and the first response is returned. */
const idempotent = { "idempotency-key": Schema.optionalKey(IdempotencyKey) };

const Received = Schema.Struct({ id: Schema.Int, createdAt: Schema.Int });

/** A message no worker has taken into the conversation yet. */
const Waiting = Schema.Struct({ id: Schema.Int, content: Content, createdAt: Schema.Int });

const ConversationsGroup = HttpApiGroup.make("conversations")
  .add(
    HttpApiEndpoint.post("start", "/conversations", {
      headers: idempotent,
      payload: Message,
      success: Schema.Struct({ conversationId: Schema.Int, ...Received.fields }).pipe(
        HttpApiSchema.status(201),
      ),
    }),
  )
  .add(
    HttpApiEndpoint.post("send", "/conversations/:id/messages", {
      params: conversation,
      headers: idempotent,
      payload: Message,
      // Saved, but not yet taken into the conversation.
      success: Received.pipe(HttpApiSchema.status(202)),
      // UnprocessableEntity: the idempotency key was used for a message to another conversation.
      error: [HttpApiError.NotFound, HttpApiError.UnprocessableEntity],
    }),
  )
  .add(
    HttpApiEndpoint.get("read", "/conversations/:id/events", {
      params: conversation,
      success: Schema.Struct({ events: Schema.Array(PlainEvent), waiting: Schema.Array(Waiting) }),
      error: HttpApiError.NotFound,
    }),
  );

export const LumkinApi = HttpApi.make("lumkin").add(SystemGroup).add(ConversationsGroup);
