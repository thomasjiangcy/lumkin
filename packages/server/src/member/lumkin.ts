import { Layer } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { CollectArrivals } from "#arrivals/collect.ts";
import { RunAutomations } from "#automations/runs.ts";
import { CalendarServices } from "#calendar/services.ts";
import { CalendarSync } from "#calendar/sync.ts";
import { EmailServices } from "#email/services.ts";
import { googleCalendars } from "#google/calendars.ts";
import { DocumentServices } from "#documents/services.ts";
import { googleDocuments } from "#google/documents.ts";
import { gmail } from "#google/email.ts";
import { WatchDrive } from "#google/turning-on.ts";
import { WatchQueue } from "#thread/queue.ts";
import { toWorkers } from "#thread/stops.ts";
import { inProcess } from "#thread/wakeup.ts";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { Google } from "#connections/google.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { Database } from "#database/database.ts";
import { environmentsInData } from "#environment/environments.ts";
import * as PlacedFiles from "#files/placed.ts";
import { TellStopped } from "#connections/telling.ts";
import { Kernel } from "#connections/kernel.ts";
import { ModelKeys } from "#connections/model-keys.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Credentials } from "#credentials/credentials.ts";
import { Parallel } from "#connections/parallel.ts";
import { Delivery } from "#external/delivery.ts";
import { Inbox } from "#external/inbox.ts";
import { Models } from "#model/models.ts";
import { WriteNotes } from "#notes/background.ts";
import { NightlyNotes } from "#notes/nightly.ts";
import { CarryOutHeld } from "#held/carry-out.ts";
import { Notify } from "#notifications/notify.ts";
import { PassOnNookChanges } from "#nooks/changes.ts";
import { NoteVectors } from "#notes/vectors.ts";
import { ParallelSearch } from "#parallel/search.ts";
import { Search } from "#search/search.ts";
import { MachineSessions } from "#machines/sessions.ts";
import { McpServers } from "#mcp/servers.ts";
import * as LocalOutputs from "#tools/outputs/local.ts";
import { fileSourcesFrom } from "#files/sources.ts";
import { telegramFiles } from "#telegram/files.ts";
import type { Telegram } from "#telegram/telegram.ts";
import { whatsAppFiles } from "#whatsapp/files.ts";
import type { WhatsApp } from "#whatsapp/whatsapp.ts";
import { toListeners } from "#updates.ts";
import { ChosenTranscriber } from "#transcription/transcribers.ts";
import { WatchProblem } from "#transcription/problem.ts";
import { Workers } from "#workers.ts";
import { MemberApp } from "./app.ts";
import { Browsers } from "./browsers.ts";
import { MemberConnectors } from "./connectors.ts";
import { JoinOthers } from "./others.ts";
import { MemberTranscribers } from "./transcribers.ts";

const Calendars = CalendarServices.layerFrom(googleCalendars).pipe(
  Layer.provide(FetchHttpClient.layer),
);

export const MemberLumkin = Layer.mergeAll(
  MemberApp.layer,
  Workers,
  WatchQueue,
  Inbox.layer,
  MachineSessions.layer,
  Delivery,
  RunAutomations,
  WatchProblem,
  TellStopped,
  NoteVectors,
  WriteNotes,
  NightlyNotes,
  CollectArrivals,
  Notify,
  PassOnNookChanges,
  CarryOutHeld,
  JoinOthers,
  WatchDrive,
).pipe(
  Layer.provide(MemberConnectors),
  Layer.provide(Browsers),
  Layer.provideMerge(CalendarSync.layer),
  Layer.provideMerge(PlacedFiles.layer),
  Layer.provide([
    Calendars,
    EmailServices.layerFrom(gmail),
    DocumentServices.layerFrom(googleDocuments),
  ]),
  Layer.provideMerge([toListeners, inProcess]),
  Layer.provide([
    Models.layer,
    Search.layer,
    ChosenTranscriber,
    McpServers.layer,
    LocalOutputs.layer,
    fileSourcesFrom<Telegram | WhatsApp>(telegramFiles, whatsAppFiles),
    environmentsInData,
    toWorkers,
  ]),
  Layer.provide([ParallelSearch, MemberTranscribers]),
  Layer.provide(ClaudeConversations.layer()),
  Layer.provide([
    ChatGpt.layer,
    Google.layer,
    OpenAiApi.layer,
    ModelKeys.layer,
    AnthropicApi.layer,
    ClaudePlan.layer,
    Parallel.layer,
    Kernel.layer,
    Credentials.layer,
    ClaudeCode.layer,
  ]),
  Layer.provideMerge(Database),
);
