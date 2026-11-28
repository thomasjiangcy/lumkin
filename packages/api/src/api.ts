import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiMiddleware,
  HttpApiSchema,
} from "effect/http-api";

import { Content, Text } from "./content.ts";
import { PlainEvent } from "./events.ts";
import {
  AuthenticationResponse,
  CreationOptions,
  RegistrationResponse,
  SessionCookie,
} from "./login.ts";

// Errors are empty responses with their status, so they're the `NoContent` kinds, which clients
// read that way.

/** Only a browser signed in as the owner may use what this is on. */
export class SignedIn extends HttpApiMiddleware.Service<SignedIn>()("lumkin/SignedIn", {
  security: { session: SessionCookie },
  error: HttpApiError.UnauthorizedNoContent,
}) {}

export const Health = Schema.Struct({
  status: Schema.Literal("ok"),
});

const SystemGroup = HttpApiGroup.make("system").add(
  HttpApiEndpoint.get("health", "/health", {
    success: Health,
    error: HttpApiError.ServiceUnavailableNoContent,
  }),
);

/** An uploaded file, by the hash `upload` returned. The server fills in the rest. */
const FileReference = Schema.Struct({
  type: Schema.Literal("file"),
  hash: Schema.String,
  name: Schema.optionalKey(Schema.String),
});

/** What someone writes, and the files they attach. */
const Message = Schema.Struct({
  content: Schema.Array(Schema.Union([Text, FileReference])).check(Schema.isMinLength(1)),
});

/**
 * Sent in an `Idempotency-Key` header, so that sending a message again, say after a lost
 * response, doesn't add it twice. One per message, across every conversation.
 */
export const IdempotencyKey = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255));

/** A file as it was uploaded. */
export const Upload = Schema.Struct({
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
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
      // UnprocessableEntity: a file that hasn't been uploaded.
      error: HttpApiError.UnprocessableEntityNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("send", "/conversations/:id/messages", {
      params: conversation,
      headers: idempotent,
      payload: Message,
      // Saved, but not yet taken into the conversation.
      success: Received.pipe(HttpApiSchema.status(202)),
      // UnprocessableEntity: a file that hasn't been uploaded, or an idempotency key used for a
      // message to another conversation.
      error: [HttpApiError.NotFoundNoContent, HttpApiError.UnprocessableEntityNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.get("read", "/conversations/:id/events", {
      params: conversation,
      success: Schema.Struct({ events: Schema.Array(PlainEvent), waiting: Schema.Array(Waiting) }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  // On the endpoints added before it.
  .middleware(SignedIn);

export class TooLarge extends Schema.TaggedError<TooLarge>()(
  "TooLarge",
  { maxBytes: Schema.Int },
  { httpApiStatus: 413 },
) {}

const FilesGroup = HttpApiGroup.make("files")
  .add(
    // The body is the file, of the media type in its Content-Type.
    HttpApiEndpoint.post("upload", "/files", {
      headers: { "content-type": Schema.String },
      success: Upload.pipe(HttpApiSchema.status(201)),
      error: TooLarge,
    }),
  )
  // On the endpoints added before it.
  .middleware(SignedIn);

/** The token from the link `lumkin init` printed. */
const token = { token: Schema.String };

// Forbidden: the link is wrong, expired or used, or Lumkin has an owner already.
const SetupGroup = HttpApiGroup.make("setup")
  .add(
    HttpApiEndpoint.post("options", "/setup/options", {
      payload: Schema.Struct(token),
      success: CreationOptions,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("register", "/setup", {
      payload: Schema.Struct({ ...token, response: RegistrationResponse }),
      // BadRequest: the passkey couldn't be verified. Signs in when it works.
      error: [HttpApiError.ForbiddenNoContent, HttpApiError.BadRequestNoContent],
    }),
  );

const SignInGroup = HttpApiGroup.make("signIn")
  .add(
    HttpApiEndpoint.post("options", "/sign-in/options", {
      // What `PublicKeyCredential.parseRequestOptionsFromJSON` takes.
      success: Schema.Unknown,
    }),
  )
  .add(
    HttpApiEndpoint.post("signIn", "/sign-in", {
      payload: Schema.Struct({ response: AuthenticationResponse }),
      // BadRequest: the passkey couldn't be verified.
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .add(HttpApiEndpoint.post("signOut", "/sign-out"));

export const LumkinApi = HttpApi.make("lumkin")
  .add(SystemGroup)
  .add(SetupGroup)
  .add(SignInGroup)
  .add(ConversationsGroup)
  .add(FilesGroup);
