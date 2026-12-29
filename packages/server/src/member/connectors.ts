import type { Effect } from "effect";

import { Connectors } from "#connections/connectors.ts";
import { filesConnector } from "#files/connector.ts";
import { googleConnector } from "#google/connector.ts";
import { kernelConnector } from "#kernel/connector.ts";
import { modelConnector } from "#model/connector.ts";
import { notificationsConnector } from "#notifications/connector.ts";
import { searchConnector } from "#search/connector.ts";
import { telegramConnector } from "#telegram/connector.ts";
import { transcriptionConnector } from "#transcription/connector.ts";

export const MemberConnectors = Connectors.layerFrom<
  Effect.Services<
    | typeof googleConnector
    | typeof modelConnector
    | typeof searchConnector
    | typeof kernelConnector
    | typeof telegramConnector
    | typeof transcriptionConnector
    | typeof notificationsConnector
  >
>(
  googleConnector,
  modelConnector,
  searchConnector,
  kernelConnector,
  telegramConnector,
  transcriptionConnector,
  filesConnector,
  notificationsConnector,
);
