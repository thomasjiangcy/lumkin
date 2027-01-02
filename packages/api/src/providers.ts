import { Schema } from "effect";

import { Device } from "./login.ts";

export const KeyProvider = Schema.Literals(["google_api"]);

export const ModelProvider = Schema.Literals([
  "claude_plan",
  "chatgpt_plan",
  "anthropic_api",
  "openai_api",
  ...KeyProvider.literals,
]);

export const ImageProvider = Schema.Literals(["google_api", "openai_api"]);

export const TranscriptionService = Schema.Literals(["cloudflare_workers_ai"]);

export const TranscriptionProvider = Schema.Literals(["local", ...TranscriptionService.literals]);

export const TranscriptionProblem = Schema.Literals(["refused", "account"]);

export const ChannelProvider = Schema.Literals(["telegram", "whatsapp"]);

export const EmailPermission = Schema.Literals(["read_email", "write_drafts", "organize_email"]);

export const CalendarPermission = Schema.Literals(["read_calendars", "change_events"]);

export const DocumentPermission = Schema.Literals(["read_files"]);

export const Permission = Schema.Literals([
  ...EmailPermission.literals,
  ...CalendarPermission.literals,
  ...DocumentPermission.literals,
]);

export const PermissionAsked = Schema.Struct({
  service: Schema.Literal("google"),
  account: Schema.String,
  permission: Permission,
});

export const Connected = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("model"), provider: ModelProvider }),
  Schema.Struct({
    kind: Schema.Literal("google"),
    account: Schema.String,
    without: Schema.optionalKey(Schema.Array(Schema.Literals(["email", "calendars"]))),
  }),
  Schema.Struct({ kind: Schema.Literal("permission"), ...PermissionAsked.fields }),
  Schema.Struct({ kind: Schema.Literal("google-drive") }),
  Schema.Struct({ kind: Schema.Literal("telegram"), account: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("whatsapp"), account: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("search") }),
  Schema.Struct({ kind: Schema.Literal("browser") }),
  Schema.Struct({ kind: Schema.Literal("transcription") }),
  Schema.Struct({ kind: Schema.Literal("machine"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("ios") }),
  Schema.Struct({ kind: Schema.Literal("device"), device: Device }),
  Schema.Struct({ kind: Schema.Literal("large-files") }),
  Schema.Struct({ kind: Schema.Literal("notifications") }),
  Schema.Struct({
    kind: Schema.Literal("files"),
    did: Schema.Literals(["moved", "deleted-old", "changed-key"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("backups"),
    did: Schema.Literals(["turned-on", "changed"]),
  }),
  Schema.Struct({ kind: Schema.Literal("invite"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("credentials"), names: Schema.Array(Schema.String) }),
]);
