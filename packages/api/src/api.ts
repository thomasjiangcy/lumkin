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

/** The largest file that can be uploaded. */
export const maxUploadBytes = 1024 ** 3;

/** The most files one message can have. */
export const filesPerMessage = 10;

/** What someone writes, and the files they attach. */
const Message = Schema.Struct({
  content: Schema.Array(Schema.Union([Text, FileReference])).check(
    Schema.isMinLength(1),
    Schema.makeFilter(
      (content) =>
        content.filter((part) => part.type === "file").length <= filesPerMessage ||
        `At most ${filesPerMessage} files`,
    ),
  ),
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

/** A thread on a message in the one being read. */
export const ThreadOn = Schema.Struct({
  id: Schema.Int,
  // The message it's on.
  parentEventId: Schema.Int,
  // The owner's messages, waiting ones too, and Lumkin's answers: the replies that end turns.
  replies: Schema.Int,
  // The latest of them, cut short, as written or else the names of its files. Nothing, with none.
  latest: Schema.NullOr(Schema.String),
  // A message waits, a turn runs, or the thread waits for main's turn to finish.
  working: Schema.Boolean,
  // Lumkin has answered in it since the owner last read it.
  unread: Schema.Boolean,
  // A card in it waits for the owner's answer.
  asking: Schema.Boolean,
});

/** Each way of connecting a model. */
export const ModelProvider = Schema.Literals([
  "claude_plan",
  "chatgpt_plan",
  "anthropic_api",
  "openai_api",
]);

/** How hard a model thinks before it answers, as every provider that takes it names it. */
export const ReasoningEffort = Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

/** Each provider as the owner and the model are told of it. */
export const providerWords: Readonly<Record<typeof ModelProvider.Type, string>> = {
  claude_plan: "Claude plan",
  chatgpt_plan: "ChatGPT plan",
  anthropic_api: "Anthropic API key",
  openai_api: "OpenAI API key",
};

/** A switch to another connected provider, or, with a name, to another of the provider's models. */
export const ModelSwitch = Schema.Struct({
  provider: ModelProvider,
  name: Schema.NullOr(Schema.String),
});

/** What a tool can need the owner to connect. */
export const Capability = Schema.Literals(["search", "google", "model", "telegram"]);

/** How each is named, to the owner and to the model. */
export const capabilityWords: Readonly<Record<typeof Capability.Type, string>> = {
  search: "web search",
  google: "Google",
  model: "a model",
  telegram: "Telegram",
};

/** What a call that asked for `capability` gives back when the owner goes on without it. */
export const declinedResult = (capability: typeof Capability.Type) =>
  `The owner chose not to connect ${capabilityWords[capability]}.`;

/**
 * What a call that asked to connect `capability` gives back once the owner connects `account`: for
 * a model, the provider.
 */
export const connectedResult = (capability: typeof Capability.Type, account: string | null) =>
  account === null
    ? "The owner connected it."
    : capability === "model"
      ? `The owner connected their ${account}, which you think with from now on.`
      : capability === "telegram"
        ? `The owner connected their Telegram bot, @${account}, at https://t.me/${account}, and paired their Telegram account with it. Messages to it don't reach you yet.`
        : `The owner connected ${account}. Its services are listed in your instructions from now on.`;

/** What a call that asked to switch models gives back once the owner says to. */
export const switchedResult = (key: "model.provider" | "model.name", value: string) =>
  key === "model.provider" && Schema.is(ModelProvider)(value)
    ? `The owner switched you to their ${providerWords[value]}.`
    : value === ""
      ? "The owner switched you back to the model you were connected with."
      : `The owner switched you to ${value}.`;

/** What a call that asked to switch models gives back when the owner says not now. */
export const notSwitchedResult = "The owner chose not to switch.";

/** The account a call's result says the owner connected, if it says so. */
export const connectedAccount = (result: string) =>
  (
    /^The owner connected (.+)\. Its services are listed in your instructions from now on\.$/.exec(
      result,
    ) ??
    /^The owner connected their (.+), which you think with from now on\.$/.exec(result) ??
    /^The owner connected their Telegram bot, (@\w+), at /.exec(result)
  )?.[1] ?? null;

/** A tool call waiting for the owner to connect `capability`, and its turn with it. */
export const Ask = Schema.Struct({
  toolCallId: Schema.String,
  capability: Capability,
  // For Google: whether the owner has made Lumkin's client already, so only signing in is left.
  clientSaved: Schema.optionalKey(Schema.Boolean),
  // For Google: whether an account is connected already, so this adds another.
  adding: Schema.optionalKey(Schema.Boolean),
  // For Google: an account whose sign-in lapsed, to sign in to again.
  account: Schema.optionalKey(Schema.String),
  // For a model: the switch to make once the owner says so.
  switching: Schema.optionalKey(ModelSwitch),
  // For Telegram: the connected bot's username, so only pairing is left.
  bot: Schema.optionalKey(Schema.String),
});

const ThreadsGroup = HttpApiGroup.make("threads")
  .add(
    // The thread on a message in main: the owner's, or Lumkin's reply. Started if the message has
    // none, so that asking again gives the same thread.
    HttpApiEndpoint.post("start", "/threads", {
      payload: Schema.Struct({ parentEventId: Schema.Int }),
      success: Schema.Struct({ id: Schema.Int }),
      // The event isn't such a message, or there is none.
      error: HttpApiError.UnprocessableEntityNoContent,
    }),
  )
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
      success: Schema.Struct({
        // The message in main it's on. Nothing, for main.
        parentEventId: Schema.NullOr(Schema.Int),
        // The last event the owner has seen in it. Nothing, before they've seen any.
        readUpTo: Schema.NullOr(Schema.Int),
        events: Schema.Array(PlainEvent),
        waiting: Schema.Array(Waiting),
        asks: Schema.Array(Ask),
        threads: Schema.Array(ThreadOn),
      }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    // The owner has seen the thread up to the event with this id. Never moves the mark back.
    HttpApiEndpoint.post("markRead", "/threads/:id/read", {
      params: thread,
      payload: Schema.Struct({ upTo: Schema.Int }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    // Ends the turn at once, as "stopped". Messages still waiting start the next one. Does nothing
    // if the thread isn't working.
    HttpApiEndpoint.post("stop", "/threads/:id/stop", { params: thread }),
  )
  .add(
    // The turn goes on without what the call asked for. Sending a message does the same.
    HttpApiEndpoint.post("decline", "/threads/:id/asks/:toolCallId/decline", {
      params: { ...thread, toolCallId: Schema.String },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    // Switches to the model the call asked to, and the turn goes on with it.
    HttpApiEndpoint.post("switchModel", "/threads/:id/asks/:toolCallId/switch", {
      params: { ...thread, toolCallId: Schema.String },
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
  .add(
    // The file's contents. Only pictures are shown in place; anything else downloads, as `name`.
    HttpApiEndpoint.get("download", "/files/:hash", {
      params: { hash: Schema.String },
      query: { name: Schema.optionalKey(Schema.String) },
      error: HttpApiError.NotFoundNoContent,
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
  // Something Lumkin uses has been connected, or no longer is.
  Schema.Struct({ type: Schema.Literal("connections-changed") }),
  // One of the owner's settings changed.
  Schema.Struct({ type: Schema.Literal("settings-changed") }),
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

/** Whether each thing Lumkin uses is connected: the model it thinks with, and the web search. */
export const Connections = Schema.Struct({
  model: Schema.Struct({ connected: Schema.Boolean }),
  search: Schema.Struct({ connected: Schema.Boolean }),
});

/**
 * OpenAI's API, or anything that answers the same way, such as a gateway. Each is optional: left
 * out, OpenAI itself, no key, for a gateway that adds its own, and the model Lumkin uses by default.
 */
export const OpenAiConnection = Schema.Struct({
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
  key: Schema.optionalKey(Schema.Redacted(Schema.NonEmptyString)),
  model: Schema.optionalKey(Schema.NonEmptyString),
  // How many tokens a prompt can have, for a model Lumkin doesn't know.
  contextWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

/**
 * Anthropic's API, connected with a key. The address and model are optional: left out, Anthropic
 * itself and the model Lumkin uses by default.
 */
export const AnthropicConnection = Schema.Struct({
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
  key: Schema.Redacted(Schema.NonEmptyString),
  model: Schema.optionalKey(Schema.NonEmptyString),
  // How many tokens a prompt can have, for a model Lumkin doesn't know.
  contextWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

/** Parallel's API, which Lumkin searches the web with, connected with a key. */
export const ParallelConnection = Schema.Struct({
  key: Schema.Redacted(Schema.NonEmptyString),
});

export const TelegramConnection = Schema.Struct({
  token: Schema.Redacted(Schema.NonEmptyString),
});

/** The client the owner made in their own Google Cloud, which every Google account signs in with. */
export const GoogleClient = Schema.Struct({
  clientId: Schema.NonEmptyString,
  secret: Schema.Redacted(Schema.NonEmptyString),
});

/**
 * Whether the Claude Code on Lumkin's machine is signed in to a Claude plan, and which. A release
 * downloads Claude Code the first time it's asked, and says how that goes until it's done.
 */
export const ClaudeStatus = Schema.TaggedUnion({
  Ready: {
    signedIn: Schema.Boolean,
    // Such as "Claude Max", once signed in, when Claude Code says.
    plan: Schema.NullOr(Schema.String),
  },
  // In bytes of the compressed download, the total once known.
  Downloading: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  DownloadFailed: {},
});

/** The owner's Claude plan, as the model. The model is optional: left out, the one Lumkin uses by default. */
export const ClaudePlanConnection = Schema.Struct({
  model: Schema.optionalKey(Schema.NonEmptyString),
});

/** Signing in to what Lumkin uses, such as a model provider. */
const ConnectionsGroup = HttpApiGroup.make("connections")
  .add(
    // Until the model is connected, messages wait.
    HttpApiEndpoint.get("list", "/connections", { success: Connections }),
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
  .add(
    HttpApiEndpoint.get("claudeStatus", "/connections/claude", {
      success: ClaudeStatus,
      // ServiceUnavailable: Claude Code isn't here, or didn't answer.
      error: HttpApiError.ServiceUnavailableNoContent,
    }),
  )
  .add(
    // Downloads Claude Code again, after its download failed.
    HttpApiEndpoint.post("retryClaudeDownload", "/connections/claude/download", {
      success: ClaudeStatus,
      error: HttpApiError.ServiceUnavailableNoContent,
    }),
  )
  .add(
    // A WebSocket to Claude Code's own sign-in, running on Lumkin's machine, sized for the page.
    // It closes when the sign-in ends, with 4000 when it couldn't start.
    HttpApiEndpoint.get("claudeSignIn", "/connections/claude/sign-in", {
      query: {
        columns: Schema.NumberFromString.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 20, maximum: 400 }),
        ),
        rows: Schema.NumberFromString.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 4, maximum: 200 }),
        ),
      },
    }),
  )
  .add(
    // The model is the owner's Claude plan from then on, through the Claude Code signed in here.
    HttpApiEndpoint.post("connectClaude", "/connections/claude", { payload: ClaudePlanConnection }),
  )
  .add(
    // The model is asked through it from then on, in place of whatever was connected before.
    // Nothing checks it first: the first call shows whether it works.
    HttpApiEndpoint.post("connectOpenAi", "/connections/openai", { payload: OpenAiConnection }),
  )
  .add(
    // The same, for Anthropic.
    HttpApiEndpoint.post("connectAnthropic", "/connections/anthropic", {
      payload: AnthropicConnection,
    }),
  )
  .add(
    // The web is searched through it from then on, after one search shows Parallel takes the key.
    // Searches waiting for it go on. BadRequest: Parallel turned the key down. ServiceUnavailable:
    // Parallel couldn't be asked.
    HttpApiEndpoint.post("connectParallel", "/connections/parallel", {
      payload: ParallelConnection,
      error: [HttpApiError.BadRequestNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.post("connectTelegram", "/connections/telegram", {
      payload: TelegramConnection,
      success: Schema.Struct({ paired: Schema.Boolean }),
      error: [HttpApiError.BadRequestNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.post("pairTelegram", "/connections/telegram/pairing", {
      success: Schema.Struct({
        username: Schema.String,
        link: Schema.String,
        expiresAt: Schema.Int,
      }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    // Saves the Google client, which every account signs in with at /connections/google/start.
    // BadRequest: it isn't a client ID from Google.
    HttpApiEndpoint.post("saveGoogleClient", "/connections/google/client", {
      payload: GoogleClient,
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  // On the endpoints added before it.
  .middleware(SignedIn);

/**
 * The owner's settings, each as set or at its default. Each key is its namespace, then the setting,
 * in snake_case.
 */
export const Settings = Schema.Struct({
  // Whether the page shows the steps Lumkin took for each answer, or only what it's doing while it
  // works.
  "ui.show_steps": Schema.Boolean,
  // Which connected provider Lumkin thinks with. Empty, whichever is connected.
  "model.provider": Schema.Union([Schema.Literal(""), ModelProvider]),
  // Which of the provider's models. Empty, the one it was connected with.
  "model.name": Schema.String,
  // How hard it thinks. Empty, as the model sees fit.
  "model.reasoning_effort": Schema.Union([Schema.Literal(""), ReasoningEffort]),
});

const SettingsGroup = HttpApiGroup.make("settings")
  .add(HttpApiEndpoint.get("read", "/settings", { success: Settings }))
  .middleware(SignedIn);

export const LumkinApi = HttpApi.make("lumkin")
  .add(SystemGroup)
  .add(SetupGroup)
  .add(SignInGroup)
  .add(ThreadsGroup)
  .add(UpdatesGroup)
  .add(FilesGroup)
  .add(ConnectionsGroup)
  .add(SettingsGroup);
