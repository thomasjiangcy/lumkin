import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiError,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";

import { Appearance } from "./appearance.ts";
import { Held } from "./held.ts";
import { Id } from "./ids.ts";
import { Language } from "./languages.ts";
import { LumkinVersion, ReleaseNotice } from "./releases.ts";
import { AnthropicApiGroup } from "./connections/anthropic-api.ts";
import { BackupsGroup } from "./connections/backups.ts";
import { ChatGptGroup } from "./connections/chatgpt.ts";
import { ClaudePlanGroup } from "./connections/claude-plan.ts";
import { ApplePushGroup } from "./connections/apple-push.ts";
import { CloudflareGroup } from "./connections/cloudflare.ts";
import { GoogleGroup } from "./connections/google.ts";
import { ModelKeyGroup } from "./connections/model-keys.ts";
import { OpenAiApiGroup } from "./connections/openai-api.ts";
import { CredentialsAsked, CredentialsGroup } from "./credentials.ts";
import { KernelGroup } from "./connections/kernel.ts";
import { ParallelGroup } from "./connections/parallel.ts";
import { FileStoreGroup } from "./connections/file-store.ts";
import { LocalTranscriptionGroup } from "./connections/local-transcription.ts";
import { TelegramGroup } from "./connections/telegram.ts";
import { WhatsAppGroup, WhatsAppProblem } from "./connections/whatsapp.ts";
import { Content, Dimensions, Text, Transcript } from "./content.ts";
import { ThreadEvent } from "./events.ts";
import { HandingOver } from "./live.ts";
import { NooksGroup } from "./nooks.ts";
import { NotificationsGroup } from "./notifications.ts";
import {
  Base64Url32,
  AuthenticationResponse,
  CreationOptions,
  Passkey,
  RegistrationResponse,
  RequestOptions,
  SignedIn,
  SignIn,
} from "./login.ts";
import {
  ChannelProvider,
  ImageProvider,
  ModelProvider,
  PermissionAsked,
  TranscriptionProblem,
  TranscriptionProvider,
  TranscriptionService,
} from "./providers.ts";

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
  dimensions: Schema.optionalKey(Dimensions),
  seconds: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  recorded: Schema.optionalKey(Schema.Literal(true)),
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
  id: Schema.Union([Schema.Literal("main"), Id]),
};

const idempotent = { "idempotency-key": Schema.optionalKey(IdempotencyKey) };

const Received = Schema.Struct({ id: Id, createdAt: Schema.Int });

export const Waiting = Schema.Struct({ id: Id, content: Content, createdAt: Schema.Int });

export const ThreadOn = Schema.Struct({
  id: Id,
  parentEventId: Id,
  replies: Schema.Int,
  latest: Schema.NullOr(Schema.String),
  working: Schema.Boolean,
  unread: Schema.Boolean,
  asking: Schema.Boolean,
});

export const ReasoningEffort = Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

export const ListedModel = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  usualEffort: Schema.NullOr(ReasoningEffort),
  efforts: Schema.NullOr(Schema.Array(ReasoningEffort)),
});

export const MainModel = Schema.Struct({
  provider: ModelProvider,
  name: Schema.String,
  effort: Schema.NullOr(ReasoningEffort),
});

export const ImageModel = Schema.Struct({ provider: ImageProvider, name: Schema.String });

export const ConnectionKind = Schema.Literals([
  "google",
  "telegram",
  "whatsapp",
  "model",
  "images",
  "search",
  "browser",
  "transcription",
  "machine",
  "ios",
  "large-files",
  "files",
  "backups",
  "notifications",
]);

export const AskKind = Schema.Literals([
  ...ConnectionKind.literals,
  "sign-ins",
  "models",
  "invite",
  "switch-model",
  "disconnect",
  "share",
  "permission",
  "google-drive",
  "credentials",
  "hand-over",
]);

export const PermissionProblem = Schema.Struct({
  at: Schema.Int,
  why: Schema.Literals(["not-allowed", "other-account", "left-out"]),
  account: Schema.optionalKey(Schema.String),
});

export const ModelSwitch = Schema.Struct({
  provider: ModelProvider,
  name: Schema.NullOr(Schema.String),
});

export const Disconnecting = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("google"),
    account: Schema.String,
    usedByOthers: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("model"),
    provider: ModelProvider,
    inUse: Schema.Boolean,
    next: Schema.NullOr(ModelProvider),
    imagesFrom: Schema.optionalKey(Schema.NullOr(ImageProvider)),
  }),
  Schema.Struct({ kind: Schema.Literal("search"), withKey: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("browser") }),
  Schema.Struct({
    kind: Schema.Literal("transcription"),
    keyFor: Schema.NullOr(TranscriptionService),
  }),
  Schema.Struct({
    kind: Schema.Literal("telegram"),
    account: Schema.String,
    ends: Schema.Literals(["pairing", "bot", "everyone"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("whatsapp"),
    account: Schema.String,
    ends: Schema.Literals(["pairing", "number", "everyone"]),
  }),
  Schema.Struct({ kind: Schema.Literal("machine"), id: Id, name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("backups"), name: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("credential"),
    variable: Schema.String,
    group: Schema.NullOr(Schema.String),
    name: Schema.String,
  }),
]);

export const Sharing = Schema.Struct({
  what: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("calendar"),
      id: Id,
      name: Schema.String,
      level: Schema.Literals(["busy", "details", "edit"]),
      newEventsHere: Schema.Boolean,
    }),
    Schema.Struct({
      kind: Schema.Literal("nook"),
      id: Id,
      name: Schema.String,
      level: Schema.Literals(["see", "use", "change"]),
    }),
  ]),
  with: Schema.Struct({
    kind: Schema.Literals(["group", "person"]),
    id: Id,
    name: Schema.String,
  }),
});

const OpenAsk = { id: Id, toolCallId: Schema.String };

const Explained = { ...OpenAsk, message: Schema.optionalKey(Schema.String) };

export const Ask = Schema.Union([
  Schema.Struct({ ...Explained, kind: ConnectionKind }),
  Schema.Struct({ ...Explained, kind: Schema.Literal("sign-ins") }),
  Schema.Struct({ ...Explained, kind: Schema.Literal("models") }),
  Schema.Struct({
    ...Explained,
    kind: Schema.Literal("invite"),
    name: Schema.String,
  }),
  Schema.Struct({
    ...OpenAsk,
    kind: Schema.Literal("switch-model"),
    to: ModelSwitch,
  }),
  Schema.Struct({
    ...OpenAsk,
    kind: Schema.Literal("disconnect"),
    from: Disconnecting,
  }),
  Schema.Struct({ ...OpenAsk, kind: Schema.Literal("share"), ...Sharing.fields }),
  Schema.Struct({
    ...OpenAsk,
    kind: Schema.Literal("permission"),
    ...PermissionAsked.fields,
    problem: Schema.optionalKey(PermissionProblem),
  }),
  Schema.Struct({
    ...OpenAsk,
    kind: Schema.Literal("google-drive"),
    page: Schema.String,
    account: Schema.optionalKey(Schema.String),
    neededBy: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    ...OpenAsk,
    kind: Schema.Literal("credentials"),
    ...CredentialsAsked.fields,
  }),
  Schema.Struct({ ...OpenAsk, kind: Schema.Literal("hand-over"), ...HandingOver.fields }),
]);

export const EarlierEvents = Schema.Struct({
  events: Schema.Array(ThreadEvent),
  earlier: Schema.NullOr(Schema.Int),
  held: Schema.Array(Held),
});

const ThreadsGroup = HttpApiGroup.make("threads")
  .add(
    HttpApiEndpoint.post("start", "/threads", {
      payload: Schema.Struct({ parentEventId: Id }),
      success: Schema.Struct({ id: Id }),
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
        parent: Schema.NullOr(ThreadEvent),
        showSteps: Schema.Boolean,
        language: Language,
        appearance: Appearance,
        earlier: Schema.NullOr(Schema.Int),
        readUpTo: Schema.NullOr(Schema.Int),
        events: Schema.Array(ThreadEvent),
        waiting: Schema.Array(Waiting),
        asks: Schema.Array(Ask),
        held: Schema.Array(Held),
        threads: Schema.Array(ThreadOn),
        browser: Schema.NullOr(Schema.Struct({ address: Schema.String, taken: Schema.Boolean })),
      }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("earlier", "/threads/:id/events/earlier", {
      params: thread,
      query: {
        before: Schema.NumberFromString.check(Schema.isInt()),
        showSteps: Schema.Boolean,
      },
      success: EarlierEvents,
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("message", "/threads/:id/messages/:eventId", {
      params: { ...thread, eventId: Id },
      success: ThreadEvent,
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("output", "/threads/:id/outputs/:eventId", {
      params: { ...thread, eventId: Id },
      success: Schema.Struct({ content: Content }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.get("stepFile", "/threads/:id/step-files/:eventId", {
      params: { ...thread, eventId: Id },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(HttpApiEndpoint.get("watchBrowser", "/threads/:id/browser", { params: thread }))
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
      params: { id: Id },
      success: Schema.Struct({ thread: Id, ask: Ask }),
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
    HttpApiEndpoint.post("acceptShare", "/threads/:id/asks/:toolCallId/share", {
      params: { ...thread, toolCallId: Schema.String },
      error: [HttpApiError.NotFoundNoContent, HttpApiError.UnprocessableEntityNoContent],
    }),
  )
  .middleware(SignedIn);

const held = { params: { id: Id }, error: HttpApiError.NotFoundNoContent };

const HeldGroup = HttpApiGroup.make("held")
  .add(HttpApiEndpoint.post("approve", "/held/:id/approve", held))
  .add(HttpApiEndpoint.post("undo", "/held/:id/undo", held))
  .add(HttpApiEndpoint.post("discard", "/held/:id/discard", held))
  .add(
    HttpApiEndpoint.post("answer", "/held/:id/answer", {
      ...held,
      payload: Schema.Struct({ choice: Schema.String }),
    }),
  )
  .middleware(SignedIn);

export class TooLarge extends Schema.TaggedError<TooLarge>()(
  "TooLarge",
  { maxBytes: Schema.Int },
  { httpApiStatus: 413 },
) {}

export class NoRoom extends Schema.TaggedError<NoRoom>()("NoRoom", {}, { httpApiStatus: 507 }) {}

const FilesGroup = HttpApiGroup.make("files")
  .add(
    HttpApiEndpoint.post("upload", "/files", {
      headers: { "content-type": Schema.String },
      success: Upload.pipe(HttpApiSchema.status(201)),
      error: [TooLarge, NoRoom, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.get("download", "/files/:hash", {
      params: { hash: Schema.String },
      query: { name: Schema.optionalKey(Schema.String) },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("transcribe", "/transcripts", {
      headers: { "content-type": Schema.String },
      success: Transcript,
      error: [TooLarge, NoRoom],
    }),
  )
  .middleware(SignedIn);

export const Update = Schema.Union([
  Schema.Struct({ type: Schema.Literal("listening") }),
  Schema.Struct({ type: Schema.Literal("thread-changed"), threadId: Id }),
  Schema.Struct({ type: Schema.Literal("connections-changed") }),
  Schema.Struct({ type: Schema.Literal("settings-changed") }),
  Schema.Struct({ type: Schema.Literal("appearance-changed") }),
  Schema.Struct({ type: Schema.Literal("sign-ins-changed") }),
  Schema.Struct({ type: Schema.Literal("release-changed") }),
  Schema.Struct({ type: Schema.Literal("nook-changed"), nookId: Id }),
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
      payload: Schema.Struct({
        ...token,
        response: RegistrationResponse,
        timeZone: Schema.optionalKey(Schema.String),
      }),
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
  .add(
    HttpApiEndpoint.post("deviceLink", "/sign-in/device/link", {
      payload: Schema.Struct({
        response: AuthenticationResponse,
        thread: thread.id,
        toolCallId: Schema.String,
      }),
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Int }),
      error: [HttpApiError.BadRequestNoContent, HttpApiError.NotFoundNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.post("connectIOS", "/sign-in/ios", {
      payload: Schema.Struct({ code: Schema.String }),
      success: Schema.Struct({ session: Schema.String }),
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("approveApp", "/sign-in/app/approve", {
      payload: Schema.Struct({ response: AuthenticationResponse, challenge: Base64Url32 }),
      success: Schema.Struct({ code: Schema.String, expiresAt: Schema.Int }),
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("connectApp", "/sign-in/app", {
      payload: Schema.Struct({ code: Schema.String, verifier: Base64Url32 }),
      success: Schema.Struct({ session: Schema.String }),
      error: HttpApiError.BadRequestNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("addingOptions", "/sign-in/device/options", {
      payload: Schema.Struct({ code: Schema.String }),
      success: CreationOptions,
      error: HttpApiError.ForbiddenNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("addDevice", "/sign-in/device", {
      payload: Schema.Struct({ code: Schema.String, response: RegistrationResponse }),
      error: [HttpApiError.ForbiddenNoContent, HttpApiError.BadRequestNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.post("removePasskey", "/passkeys/remove", {
      payload: Schema.Struct({ id: Schema.String, response: AuthenticationResponse }),
      success: Schema.Struct({ signedOut: Schema.Array(Id) }),
      error: [HttpApiError.BadRequestNoContent, HttpApiError.NotFoundNoContent],
    }),
  )
  .add(HttpApiEndpoint.post("signOut", "/sign-out"));

const TelegramVisitsGroup = HttpApiGroup.make("telegramVisits").add(
  HttpApiEndpoint.post("start", "/telegram/visits", {
    payload: Schema.Struct({
      signed: Schema.String.check(Schema.isMaxLength(4000)),
      nook: Id,
    }),
    success: Schema.Struct({ guest: Schema.Boolean }),
    error: HttpApiError.ForbiddenNoContent,
  }),
);

const SignInsGroup = HttpApiGroup.make("signIns")
  .add(HttpApiEndpoint.get("list", "/sign-ins", { success: Schema.Array(SignIn) }))
  .add(HttpApiEndpoint.get("passkeys", "/passkeys", { success: Schema.Array(Passkey) }))
  .add(
    HttpApiEndpoint.delete("end", "/sign-ins/:id", {
      params: { id: Id },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(HttpApiEndpoint.delete("endOthers", "/sign-ins"))
  .add(
    HttpApiEndpoint.post("confirm", "/sign-ins/:id/confirm", {
      params: { id: Id },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("finish", "/threads/:id/asks/:toolCallId/sign-ins", {
      params: { ...thread, toolCallId: Schema.String },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);

const release = {
  params: { version: Schema.String },
  error: HttpApiError.NotFoundNoContent,
};

const ReleaseGroup = HttpApiGroup.make("release")
  .add(HttpApiEndpoint.get("read", "/release", { success: Schema.NullOr(ReleaseNotice) }))
  .add(HttpApiEndpoint.get("version", "/version", { success: LumkinVersion }))
  .add(HttpApiEndpoint.post("update", "/release/:version/update", release))
  .add(HttpApiEndpoint.post("skip", "/release/:version/skip", release))
  .middleware(SignedIn);

const refused = { refused: Schema.Boolean };

export const Connection = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model"), provider: ModelProvider, ...refused }),
  Schema.Struct({ kind: Schema.Literal("search"), ...refused }),
  Schema.Struct({ kind: Schema.Literal("browser") }),
  Schema.Struct({ kind: Schema.Literal("google"), account: Schema.String, ...refused }),
  Schema.Struct({
    kind: Schema.Literal("telegram"),
    account: Schema.String,
    canReconnect: Schema.Boolean,
    ...refused,
  }),
  Schema.Struct({
    kind: Schema.Literal("whatsapp"),
    account: Schema.String,
    canReconnect: Schema.Boolean,
    problem: Schema.NullOr(WhatsAppProblem),
  }),
  Schema.Struct({
    kind: Schema.Literal("transcription"),
    provider: TranscriptionProvider,
    problem: Schema.NullOr(TranscriptionProblem),
  }),
]);

const ConnectionsGroup = HttpApiGroup.make("connections")
  .add(HttpApiEndpoint.get("list", "/connections", { success: Schema.Array(Connection) }))
  .add(
    HttpApiEndpoint.post("acceptDisconnect", "/threads/:id/asks/:toolCallId/disconnect", {
      params: { ...thread, toolCallId: Schema.String },
      error: [HttpApiError.NotFoundNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.post("checkTranscription", "/connections/transcription/check", {
      success: Schema.Struct({ works: Schema.Boolean }),
      error: [HttpApiError.ForbiddenNoContent, HttpApiError.ServiceUnavailableNoContent],
    }),
  )
  .middleware(SignedIn);

const ModelGroup = HttpApiGroup.make("model")
  .add(
    HttpApiEndpoint.get("chosen", "/models", {
      success: Schema.Struct({
        main: Schema.NullOr(Schema.Struct({ ...MainModel.fields, model: ListedModel })),
        images: Schema.NullOr(Schema.Struct({ ...ImageModel.fields, model: ListedModel })),
        connected: Schema.Array(ModelProvider),
      }),
    }),
  )
  .add(
    HttpApiEndpoint.get("available", "/models/available", {
      success: Schema.Array(
        Schema.Struct({
          provider: ModelProvider,
          models: Schema.NullOr(Schema.Array(ListedModel)),
          images: Schema.NullOr(Schema.Array(ListedModel)),
        }),
      ),
    }),
  )
  .add(
    HttpApiEndpoint.post("choose", "/models", {
      payload: Schema.Struct({
        ...MainModel.fields,
        images: Schema.optionalKey(ImageModel),
        asked: Schema.optionalKey(Schema.Struct({ thread: thread.id, toolCallId: Schema.String })),
      }),
      error: [HttpApiError.UnprocessableEntityNoContent, HttpApiError.NotFoundNoContent],
    }),
  )
  .add(
    HttpApiEndpoint.post("use", "/connections/model", {
      payload: Schema.Struct({ provider: ModelProvider }),
      error: HttpApiError.UnprocessableEntityNoContent,
    }),
  )
  .add(
    HttpApiEndpoint.post("acceptSwitch", "/threads/:id/asks/:toolCallId/switch", {
      params: { ...thread, toolCallId: Schema.String },
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);

const MachinesGroup = HttpApiGroup.make("machines")
  .add(
    HttpApiEndpoint.post("joinCode", "/threads/:id/asks/:toolCallId/join-code", {
      params: { ...thread, toolCallId: Schema.String },
      success: Schema.Struct({ code: Schema.String, expiresAt: Schema.Int }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);

const InvitesGroup = HttpApiGroup.make("invites")
  .add(
    HttpApiEndpoint.post("link", "/threads/:id/asks/:toolCallId/invite-link", {
      params: { ...thread, toolCallId: Schema.String },
      success: Schema.Struct({ url: Schema.String, expiresAt: Schema.Int }),
      error: HttpApiError.NotFoundNoContent,
    }),
  )
  .middleware(SignedIn);

export const Settings = Schema.Struct({
  "ui.show_steps": Schema.Boolean,
  "model.provider": Schema.Union([Schema.Literal(""), ModelProvider]),
  "model.name": Schema.String,
  "model.reasoning_effort": Schema.Union([Schema.Literal(""), ReasoningEffort]),
  "image_model.provider": Schema.Union([Schema.Literal(""), ImageProvider]),
  "image_model.name": Schema.String,
  "locale.time_zone": Schema.String,
  "locale.language": Language,
  "search.enabled": Schema.Boolean,
  "schedule.unasked": Schema.Boolean,
  "notifications.place": Schema.Literals(["", "app", ...ChannelProvider.literals]),
  "releases.notify": Schema.Boolean,
});

export const ControlApi = HttpApi.make("control")
  .add(SystemGroup)
  .add(SetupGroup)
  .add(SignInGroup)
  .add(TelegramVisitsGroup);

export const MemberApi = HttpApi.make("member")
  .add(ThreadsGroup)
  .add(UpdatesGroup)
  .add(FilesGroup)
  .add(ConnectionsGroup)
  .add(ModelGroup)
  .add(ClaudePlanGroup)
  .add(ChatGptGroup)
  .add(AnthropicApiGroup)
  .add(OpenAiApiGroup)
  .add(ModelKeyGroup)
  .add(ParallelGroup)
  .add(KernelGroup)
  .add(CredentialsGroup)
  .add(TelegramGroup)
  .add(WhatsAppGroup)
  .add(GoogleGroup)
  .add(CloudflareGroup)
  .add(ApplePushGroup)
  .add(LocalTranscriptionGroup)
  .add(FileStoreGroup)
  .add(BackupsGroup)
  .add(MachinesGroup)
  .add(InvitesGroup)
  .add(SignInsGroup)
  .add(NotificationsGroup)
  .add(NooksGroup)
  .add(HeldGroup)
  .add(ReleaseGroup);

export const LumkinApi = HttpApi.make("lumkin").addHttpApi(ControlApi).addHttpApi(MemberApi);
