import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";

import { Content, PlainEvent, Text } from "#conversation/events.ts";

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

const Received = Schema.Struct({ id: Schema.Int, createdAt: Schema.Int });

/** A message no worker has taken into the conversation yet. */
const Waiting = Schema.Struct({ id: Schema.Int, content: Content, createdAt: Schema.Int });

const ConversationsGroup = HttpApiGroup.make("conversations")
  .add(
    HttpApiEndpoint.post("start", "/conversations", {
      payload: Message,
      success: Schema.Struct({ conversationId: Schema.Int, ...Received.fields }).pipe(
        HttpApiSchema.status(201),
      ),
    }),
  )
  .add(
    HttpApiEndpoint.post("send", "/conversations/:id/messages", {
      params: conversation,
      payload: Message,
      // Saved, but not yet taken into the conversation.
      success: Received.pipe(HttpApiSchema.status(202)),
      error: HttpApiError.NotFound,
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
