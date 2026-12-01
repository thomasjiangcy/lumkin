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
  RequestOptions,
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
 * response, doesn't add it twice. One per message, across every thread.
 */
export const IdempotencyKey = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255));

/** A file as it was uploaded. */
export const Upload = Schema.Struct({
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
});

/** A thread by its id, or the main thread by the word, since a client isn't told its id. */
const thread = {
  id: Schema.Union([Schema.Literal("main"), Schema.NumberFromString.check(Schema.isInt())]),
};

/** Sent again with the same key, a message is added once, and the first response is returned. */
const idempotent = { "idempotency-key": Schema.optionalKey(IdempotencyKey) };

const Received = Schema.Struct({ id: Schema.Int, createdAt: Schema.Int });

/** A message no worker has taken into the thread yet. */
export const Waiting = Schema.Struct({ id: Schema.Int, content: Content, createdAt: Schema.Int });

const ThreadsGroup = HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.post("send", "/threads/:id/messages", {
      params: thread,
      headers: idempotent,
      payload: Message,
      // Saved, but not yet taken into the thread.
      success: Received.pipe(HttpApiSchema.status(202)),
      // UnprocessableEntity: a file that hasn't been uploaded, or an idempotency key used for a
      // message to another thread.
      error: [HttpApiError.NotFoundNoContent, HttpApiError.UnprocessableEntityNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.get("read", "/threads/:id/events", {
      params: thread,
      // The id of the last event a reader has, to be given only the ones after it.
      query: { after: Schema.optionalKey(Schema.NumberFromString.check(Schema.isInt())) },
      success: Schema.Struct({ events: Schema.Array(PlainEvent), waiting: Schema.Array(Waiting) }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    // Ends the turn at once, as "stopped". Messages still waiting start the next one. Does nothing
    // if the thread isn't working.
    HttpApiEndpoint.post("stop", "/threads/:id/stop", { params: thread }),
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

/**
 * What a listener is told, about anything in the app. An update says what to read again, never
 * what it now holds. A new kind of update is a new member here.
 */
export const Update = Schema.Union([
  // Sent first, each time a listener connects. Anything may have changed before it.
  Schema.Struct({ type: Schema.Literal("listening") }),
  // The thread has something new to read: an event, or a change in what's waiting.
  Schema.Struct({ type: Schema.Literal("thread-changed"), threadId: Schema.Int }),
  // What Lumkin asks the owner for has changed.
  Schema.Struct({ type: Schema.Literal("asks-changed") }),
]);

const UpdatesGroup = HttpApiGroup.make("updates")
  .add(
    // Server-sent events, one stream for the whole app. A client that reads what it shows on
    // "listening", and what each later update names, misses nothing, also after connecting again.
    HttpApiEndpoint.get("listen", "/updates", {
      // The comments in between keep a proxy from closing a stream that has been quiet.
      success: HttpApiSchema.StreamSse({ data: Update, keepAlive: "20 seconds" }),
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
      success: RequestOptions,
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

/**
 * Something Lumkin is waiting on the owner for: a model to think with, or a key a tool needs.
 * `rejected` once a key given for it was turned down.
 */
export const Ask = Schema.Struct({
  id: Schema.Int,
  connection: Schema.Literals(["model", "search"]),
  rejected: Schema.Boolean,
});

/** Signing in to what Lumkin uses, such as a model provider. */
const ConnectionsGroup = HttpApiGroup.make("connections")
  .add(
    // Until it's given what it asks for, messages wait.
    HttpApiEndpoint.get("asks", "/asks", { success: Schema.Struct({ asks: Schema.Array(Ask) }) }),
  )
  .add(
    // Where the owner signs in to ChatGPT, to use their plan.
    HttpApiEndpoint.post("signInToChatGpt", "/connections/chatgpt/sign-in", {
      success: Schema.Struct({ url: Schema.String }),
    }),
  )
  .add(
    HttpApiEndpoint.post("finishChatGpt", "/connections/chatgpt/finish", {
      // The address the owner's browser ended up on. It holds a code to sign in with.
      payload: Schema.Struct({ address: Schema.Redacted(Schema.String) }),
      // BadRequest: it didn't sign in, so the owner starts again.
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  // On the endpoints added before it.
  .middleware(SignedIn);

export const LumkinApi = HttpApi.make("lumkin")
  .add(SystemGroup)
  .add(SetupGroup)
  .add(SignInGroup)
  .add(ThreadsGroup)
  .add(UpdatesGroup)
  .add(FilesGroup)
  .add(ConnectionsGroup);
