import type { Html } from "@effect/ui/html";

import type { Ask } from "@lumkin/api";
import { titleFor } from "#domain/asks.ts";
import type { ThreadId } from "#queries/read-thread.ts";
import { BackupsAsk } from "./backups-ask.ts";
import { ConfirmAsk } from "./confirm-ask.ts";
import { CredentialsAsk } from "./credentials-ask.ts";
import { FileStoreAsk } from "./file-store-ask.ts";
import { GoogleAsk } from "./google-ask.ts";
import { GoogleDriveAsk } from "./google-drive-ask.ts";
import { HandOverAsk } from "./hand-over-ask.ts";
import { DeviceAsk } from "./device-ask.ts";
import { InviteAsk } from "./invite-ask.ts";
import { MachineAsk } from "./machine-ask.ts";
import { ModelCard } from "./model-card.ts";
import { ModelsAsk } from "./models-ask.ts";
import { NotificationsAsk } from "./notifications-ask.ts";
import { PermissionAsk } from "./permission-ask.ts";
import { KernelAsk } from "./kernel-ask.ts";
import { SearchAsk } from "./search-ask.ts";
import { SignInsAsk } from "./sign-ins-ask.ts";
import { TranscriptionAsk } from "./transcription-ask.ts";
import { TelegramAsk } from "./telegram-ask.ts";
import { TelegramLargeFilesAsk } from "./telegram-large-files-ask.ts";
import { WhatsAppAsk } from "./whatsapp-ask.ts";

export const AskCard = <M>(
  h: Html.H<M>,
  options: {
    readonly ask: typeof Ask.Type;
    readonly thread: typeof ThreadId.Type;
    readonly origin: string;
    readonly cloudflare?: boolean;
    readonly inApp?: boolean;
  },
) => {
  const { ask, thread, origin, cloudflare = false, inApp = false } = options;
  const { toolCallId } = ask;
  const key = `ask-${toolCallId}`;

  switch (ask.kind) {
    case "model":
      return ModelCard(h, {
        key,
        props: { start: "providers", welcome: null, asking: { thread, toolCallId } },
      });
    case "images":
      return ModelCard(h, {
        key,
        props: { start: "images", welcome: null, asking: { thread, toolCallId } },
      });
    case "models":
      return ModelsAsk(h, { key, props: { id: key, thread, toolCallId } });
    case "switch-model":
    case "disconnect":
    case "share":
      return ConfirmAsk(h, { key, props: { id: key, thread, toolCallId, asked: ask } });
    case "google":
      return GoogleAsk(h, {
        key,
        props: {
          id: key,
          thread,
          toolCallId,
          returnAddress: `${origin}/connections/google/finish`,
        },
      });
    case "permission":
      return PermissionAsk(h, {
        key,
        props: {
          id: key,
          thread,
          toolCallId,
          askId: ask.id,
          asked: { service: ask.service, account: ask.account, permission: ask.permission },
          problem: ask.problem ?? null,
        },
      });
    case "google-drive":
      return GoogleDriveAsk(h, {
        key,
        props: { id: key, thread, toolCallId, page: ask.page, neededBy: ask.neededBy ?? null },
      });
    case "telegram":
      return TelegramAsk(h, {
        key,
        props: {
          id: key,
          thread,
          toolCallId,
          reconnecting: null,
        },
      });
    case "whatsapp":
      return WhatsAppAsk(h, {
        key,
        props: { id: key, thread, toolCallId, reconnecting: false },
      });
    case "large-files":
      return TelegramLargeFilesAsk(h, { key, props: { id: key, thread, toolCallId } });
    case "files":
      return FileStoreAsk(h, { key, props: { id: key, thread, toolCallId } });
    case "backups":
      return BackupsAsk(h, { key, props: { id: key, thread, toolCallId } });
    case "notifications":
      return NotificationsAsk(h, { key, props: { id: key, asked: { thread, toolCallId } } });
    case "machine":
      return MachineAsk(h, { key, props: { id: key, thread, toolCallId, origin } });
    case "ios":
      return DeviceAsk(h, { key, props: { id: key, thread, toolCallId } });
    case "sign-ins":
      return SignInsAsk(h, {
        key,
        props: { id: key, thread, toolCallId, managesPasskeys: !inApp },
      });
    case "invite":
      return InviteAsk(h, { key, props: { id: key, thread, toolCallId, name: ask.name } });
    case "transcription":
      return TranscriptionAsk(h, {
        key,
        props: { id: key, thread, toolCallId, start: cloudflare ? "cloudflare" : "local" },
      });
    case "search":
      return SearchAsk(h, { key, props: { id: key, thread, toolCallId } });
    case "credentials":
      return CredentialsAsk(h, {
        key,
        props: {
          id: key,
          thread,
          toolCallId,
          title: titleFor(ask),
          asked: ask,
        },
      });
    case "hand-over":
      return HandOverAsk(h, {
        key,
        props: { id: key, thread, toolCallId, title: titleFor(ask), reason: ask.message },
      });
    case "browser":
      return KernelAsk(h, { key, props: { id: key, thread, toolCallId } });
  }
};
