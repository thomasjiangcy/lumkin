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

const FileReference = Schema.Struct({
  type: Schema.Literal("file"),
  hash: Schema.String,
  name: Schema.optionalKey(Schema.String),
});

export const maxUploadBytes = 1024 ** 3;

export const filesPerMessage = 10;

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

export const IdempotencyKey = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(255));

export const Upload = Schema.Struct({
  hash: Schema.String,
  mediaType: Schema.String,
  size: Schema.Int,
});

const thread = {
  id: Schema.Union([Schema.Literal("main"), Schema.NumberFromString.check(Schema.isInt())]),
};

const idempotent = { "idempotency-key": Schema.optionalKey(IdempotencyKey) };

const Received = Schema.Struct({ id: Schema.Int, createdAt: Schema.Int });

export const Waiting = Schema.Struct({ id: Schema.Int, content: Content, createdAt: Schema.Int });

export const ThreadOn = Schema.Struct({
  id: Schema.Int,
  parentEventId: Schema.Int,
  replies: Schema.Int,
  latest: Schema.NullOr(Schema.String),
  working: Schema.Boolean,
  unread: Schema.Boolean,
  asking: Schema.Boolean,
});

export const ModelProvider = Schema.Literals([
  "claude_plan",
  "chatgpt_plan",
  "anthropic_api",
  "openai_api",
]);

export const ReasoningEffort = Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

export const providerWords: Readonly<Record<typeof ModelProvider.Type, string>> = {
  claude_plan: "Claude plan",
  chatgpt_plan: "ChatGPT plan",
  anthropic_api: "Anthropic API key",
  openai_api: "OpenAI API key",
};

export const ModelSwitch = Schema.Struct({
  provider: ModelProvider,
  name: Schema.NullOr(Schema.String),
});

export const Capability = Schema.Literals(["search", "google", "model", "telegram"]);

export const capabilityWords: Readonly<Record<typeof Capability.Type, string>> = {
  search: "web search",
  google: "Google",
  model: "a model",
  telegram: "Telegram",
};

export const declinedResult = (capability: typeof Capability.Type) =>
  `The owner chose not to connect ${capabilityWords[capability]}.`;

export const connectedResult = (capability: typeof Capability.Type, account: string | null) =>
  account === null
    ? "The owner connected it."
    : capability === "model"
      ? `The owner connected their ${account}, which you think with from now on.`
      : capability === "telegram"
        ? `The owner connected their Telegram bot, @${account}, at https://t.me/${account}, and paired their Telegram account with it. Their messages to it reach you in a thread of its own, and your replies there go back to them on Telegram.`
        : `The owner connected ${account}. Its services are listed in your instructions from now on.`;

export const switchedResult = (key: "model.provider" | "model.name", value: string) =>
  key === "model.provider" && Schema.is(ModelProvider)(value)
    ? `The owner switched you to their ${providerWords[value]}.`
    : value === ""
      ? "The owner switched you back to the model you were connected with."
      : `The owner switched you to ${value}.`;

export const switchQuestion = ({ provider, name }: typeof ModelSwitch.Type) =>
  name === null
    ? `Switch to your ${providerWords[provider]}?`
    : name === ""
      ? `Switch back to your ${providerWords[provider]}'s own model?`
      : `Switch to ${name}?`;

export const notSwitchedResult = "The owner chose not to switch.";

export const connectedAccount = (result: string) =>
  (
    /^The owner connected (.+)\. Its services are listed in your instructions from now on\.$/.exec(
      result,
    ) ??
    /^The owner connected their (.+), which you think with from now on\.$/.exec(result) ??
    /^The owner connected their Telegram bot, (@\w+), at /.exec(result)
  )?.[1] ?? null;

export const Ask = Schema.Struct({
  toolCallId: Schema.String,
  capability: Capability,
  clientSaved: Schema.optionalKey(Schema.Boolean),
  adding: Schema.optionalKey(Schema.Boolean),
  account: Schema.optionalKey(Schema.String),
  switching: Schema.optionalKey(ModelSwitch),
  bot: Schema.optionalKey(Schema.String),
  paired: Schema.optionalKey(Schema.Boolean),
  ranOut: Schema.optionalKey(Schema.Boolean),
});

const ThreadsGroup = HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.post("start", "/threads", {
      payload: Schema.Struct({ parentEventId: Schema.Int }),
      success: Schema.Struct({ id: Schema.Int }),
      error: HttpApiError.UnprocessableEntityNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("send", "/threads/:id/messages", {
      params: thread,
      headers: idempotent,
      payload: Message,
      success: Received.pipe(HttpApiSchema.status(202)),
      error: [HttpApiError.NotFoundNoContent, HttpApiError.UnprocessableEntityNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.get("read", "/threads/:id/events", {
      params: thread,
      query: { after: Schema.optionalKey(Schema.NumberFromString.check(Schema.isInt())) },
      success: Schema.Struct({
        parentEventId: Schema.NullOr(Schema.Int),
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
    HttpApiEndpoint.post("markRead", "/threads/:id/read", {
      params: thread,
      payload: Schema.Struct({ upTo: Schema.Int }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(HttpApiEndpoint.post("stop", "/threads/:id/stop", { params: thread }))
  .add(
    HttpApiEndpoint.get("ask", "/open-asks/:id", {
      params: { id: Schema.NumberFromString.check(Schema.isInt()) },
      success: Schema.Struct({ thread: Schema.Int, asks: Schema.NonEmptyArray(Ask) }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("decline", "/threads/:id/asks/:toolCallId/decline", {
      params: { ...thread, toolCallId: Schema.String },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("switchModel", "/threads/:id/asks/:toolCallId/switch", {
      params: { ...thread, toolCallId: Schema.String },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);

export class TooLarge extends Schema.TaggedError<TooLarge>()(
  "TooLarge",
  { maxBytes: Schema.Int },
  { httpApiStatus: 413 },
) {}

const FilesGroup = HttpApiGroup.make("files")
  .add(
    HttpApiEndpoint.post("upload", "/files", {
      headers: { "content-type": Schema.String },
      success: Upload.pipe(HttpApiSchema.status(201)),
      error: TooLarge,
    }),
  )
  .add(
    HttpApiEndpoint.get("download", "/files/:hash", {
      params: { hash: Schema.String },
      query: { name: Schema.optionalKey(Schema.String) },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);

export const Update = Schema.Union([
  Schema.Struct({ type: Schema.Literal("listening") }),
  Schema.Struct({ type: Schema.Literal("thread-changed"), threadId: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("connections-changed") }),
  Schema.Struct({ type: Schema.Literal("settings-changed") }),
]);

const UpdatesGroup = HttpApiGroup.make("updates")
  .add(
    HttpApiEndpoint.get("listen", "/updates", {
      success: HttpApiSchema.StreamSse({ data: Update, keepAlive: "20 seconds" }),
    }),
  )
  .middleware(SignedIn);

const token = { token: Schema.String };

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
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .add(HttpApiEndpoint.post("signOut", "/sign-out"));

export const Connections = Schema.Struct({
  model: Schema.Struct({ connected: Schema.Boolean, refused: Schema.NullOr(ModelProvider) }),
  search: Schema.Struct({ connected: Schema.Boolean }),
  telegram: Schema.Struct({
    bot: Schema.NullOr(Schema.String),
    started: Schema.Boolean,
    refused: Schema.Boolean,
  }),
});

export const OpenAiConnection = Schema.Struct({
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
  key: Schema.optionalKey(Schema.Redacted(Schema.NonEmptyString)),
  model: Schema.optionalKey(Schema.NonEmptyString),
  contextWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export const AnthropicConnection = Schema.Struct({
  url: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))),
  key: Schema.Redacted(Schema.NonEmptyString),
  model: Schema.optionalKey(Schema.NonEmptyString),
  contextWindow: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export const ParallelConnection = Schema.Struct({
  key: Schema.Redacted(Schema.NonEmptyString),
});

export const TelegramConnection = Schema.Struct({
  token: Schema.Redacted(Schema.NonEmptyString),
});

export const GoogleClient = Schema.Struct({
  clientId: Schema.NonEmptyString,
  secret: Schema.Redacted(Schema.NonEmptyString),
});

export const ClaudeStatus = Schema.TaggedUnion({
  Ready: {
    signedIn: Schema.Boolean,
    plan: Schema.NullOr(Schema.String),
  },
  Downloading: { received: Schema.Number, total: Schema.NullOr(Schema.Number) },
  DownloadFailed: {},
});

export const ClaudePlanConnection = Schema.Struct({
  model: Schema.optionalKey(Schema.NonEmptyString),
});

const ConnectionsGroup = HttpApiGroup.make("connections")
  .add(HttpApiEndpoint.get("list", "/connections", { success: Connections }))
  .add(
    HttpApiEndpoint.post("signInToChatGpt", "/connections/chatgpt/sign-in", {
      success: Schema.Struct({ url: Schema.String }),
    }),
  )
  .add(
    HttpApiEndpoint.post("finishChatGpt", "/connections/chatgpt/finish", {
      payload: Schema.Struct({ address: Schema.Redacted(Schema.String) }),
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("claudeStatus", "/connections/claude", {
      success: ClaudeStatus,
      error: HttpApiError.ServiceUnavailableNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("retryClaudeDownload", "/connections/claude/download", {
      success: ClaudeStatus,
      error: HttpApiError.ServiceUnavailableNoContent,
    }),
  )
  .add(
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
    HttpApiEndpoint.post("connectClaude", "/connections/claude", { payload: ClaudePlanConnection }),
  )
  .add(HttpApiEndpoint.post("connectOpenAi", "/connections/openai", { payload: OpenAiConnection }))
  .add(
    HttpApiEndpoint.post("connectAnthropic", "/connections/anthropic", {
      payload: AnthropicConnection,
    }),
  )
  .add(
    HttpApiEndpoint.post("connectParallel", "/connections/parallel", {
      payload: ParallelConnection,
      error: [HttpApiError.BadRequestNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .add(HttpApiEndpoint.post("useFreeSearch", "/connections/parallel/free"))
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
    HttpApiEndpoint.post("saveGoogleClient", "/connections/google/client", {
      payload: GoogleClient,
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .middleware(SignedIn);

export const Settings = Schema.Struct({
  "ui.show_steps": Schema.Boolean,
  "model.provider": Schema.Union([Schema.Literal(""), ModelProvider]),
  "model.name": Schema.String,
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
