import type { Effect } from "effect";

import { backupsConnector } from "#backups/connector.ts";
import { Connectors } from "#connections/connectors.ts";
import { filesConnector } from "#files/connector.ts";
import { googleConnector } from "#google/connector.ts";
import { imagesConnector } from "#images/connector.ts";
import { kernelConnector } from "#kernel/connector.ts";
import { modelConnector } from "#model/connector.ts";
import { notificationsConnector } from "#notifications/connector.ts";
import { searchConnector } from "#search/connector.ts";
import { telegramConnector } from "#telegram/connector.ts";
import { transcriptionConnector } from "#transcription/connector.ts";
import { whatsAppConnector } from "#whatsapp/connector.ts";

export const MemberConnectors = Connectors.layerFrom<
  Effect.Services<
    | typeof googleConnector
    | typeof modelConnector
    | typeof searchConnector
    | typeof kernelConnector
    | typeof telegramConnector
    | typeof whatsAppConnector
    | typeof transcriptionConnector
    | typeof notificationsConnector
    | typeof backupsConnector
  >
>(
  googleConnector,
  modelConnector,
  imagesConnector,
  searchConnector,
  kernelConnector,
  telegramConnector,
  whatsAppConnector,
  transcriptionConnector,
  filesConnector,
  backupsConnector,
  notificationsConnector,
);
