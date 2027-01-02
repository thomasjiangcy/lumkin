import { CalendarServices } from "#calendar/services.ts";
import { CalendarSync } from "#calendar/sync.ts";
import { Places } from "#files/places.ts";
import { fileSourcesFrom } from "#files/sources.ts";
import { Channels } from "#external/channel.ts";
import { MemberChannels, VisitorAccounts } from "#member/channels.ts";
import { telegramFiles } from "#telegram/files.ts";
import { whatsAppFiles } from "#whatsapp/files.ts";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { ConfigProvider, Effect, FileSystem, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudeExecutable } from "#claude-code/executable.ts";
import { ClaudeCode } from "#claude-code/program.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ClaudeConversations } from "#claude-code/model.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { Backups } from "#backups/backups.ts";
import { Restic } from "#backups/restic.ts";
import { ApplePush } from "#connections/apple-push.ts";
import { Cloudflare } from "#connections/cloudflare.ts";
import { TranscriptionProblem } from "#transcription/problem.ts";
import { LocalTranscription } from "#transcription/local/transcription.ts";
import { MemberTranscribers } from "#member/transcribers.ts";
import { TranscriptionModels } from "#transcription/local/models.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { Credentials } from "#credentials/credentials.ts";
import { Kernel } from "#connections/kernel.ts";
import { ModelKeys } from "#connections/model-keys.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { Parallel } from "#connections/parallel.ts";
import { Telegram } from "#telegram/telegram.ts";
import { WhatsApp } from "#whatsapp/whatsapp.ts";
import type { Mtproto } from "#telegram/mtproto.ts";
import { Online } from "#machines/online.ts";
import { Embedding } from "#embedding/embedding.ts";
import { EmbeddingModel } from "#embedding/model.ts";
import { Connectors } from "#connections/connectors.ts";
import { DocumentServices } from "#documents/services.ts";
import { EmailServices } from "#email/services.ts";
import { googleDocuments } from "#google/documents.ts";
import { gmail } from "#google/email.ts";
import { McpServers } from "#mcp/servers.ts";
import { Browsers, SharedBrowsing } from "#member/browsers.ts";
import { MemberConnectors } from "#member/connectors.ts";
import { Models } from "#model/models.ts";
import { Chrome } from "#browser/chrome.ts";
import { NookChanges } from "#nooks/changes.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { ParallelSearch } from "#parallel/search.ts";
import { Search } from "#search/search.ts";
import { toListeners } from "#updates.ts";
import { Control } from "#control/control.ts";
import { operatorId } from "#control/members.ts";
import { Member } from "#member/member.ts";
import { Database } from "#database/database.ts";
import { Environment } from "#environment/environment.ts";
import { Environments } from "#environment/environments.ts";
import { localIn, NoSnapshots } from "./local-workspaces.ts";
import * as LocalFiles from "#files/local.ts";
import { restic } from "./backups/restic-program.ts";

export const Owner = Effect.map(operatorId, Member.layer).pipe(
  Layer.unwrap,
  Layer.provideMerge(Control.layer),
);

export const someoneIn = (folder: string) =>
  Layer.merge(Control.layer, Layer.succeed(Member, { id: "someone", folder })).pipe(
    Layer.provide(
      ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: folder }), {
        asPrimary: true,
      }),
    ),
  );

export const main = "00000000-0000-4000-8000-000000000001";
export const side = "00000000-0000-4000-8000-000000000002";
export const owner = "00000000-0000-4000-8000-000000000003";
export const nothing = "00000000-0000-4000-8000-000000000009";

export const eventAt = Effect.fnUntraced(function* (seq: number) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ readonly id: string }>`select id from events where seq = ${seq}`;

  return found?.id ?? nothing;
});

const knownIds = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`update threads set id = ${main} where main = 1`;
    yield* sql`update people set id = ${owner} where owner = 1`;
    yield* sql`insert into threads ${sql.insert({ id: side, created_at: 0 })}`;
  }),
);

export const inNewDataDirectory = <A, E, R>(
  layer: Layer.Layer<A | SqlClient.SqlClient, E, R>,
  url = "http://localhost",
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    return Layer.provideMerge(knownIds, layer).pipe(
      Layer.provideMerge(Layer.merge(ApplePush.layer, Channels.layerFrom<never>())),
      Layer.provideMerge(Owner),
      Layer.provideMerge(
        ConfigProvider.layerAdd(
          ConfigProvider.fromUnknown({
            LUMKIN_DATA_DIR: directory,
            LUMKIN_URL: url,
          }),
          { asPrimary: true },
        ),
      ),
    );
  }).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

export const NewWorkspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return localIn(yield* fs.makeTempDirectoryScoped());
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

export const MainWorkspace = Layer.mergeAll(
  LocalFiles.layer,
  Layer.effect(
    Environment,
    Effect.flatMap(Environments, ({ forThread }) => forThread(main)),
  ).pipe(Layer.provide(NewWorkspace)),
);

export const NewDatabase = inNewDataDirectory(Database);

export const OnlyOwnCalendars = CalendarSync.layer.pipe(
  Layer.provideMerge(CalendarServices.layerFrom<never>()),
);

export const NothingConnected = Layer.mergeAll(
  Connectors.layerFrom<never>(),
  CalendarServices.layerFrom<never>(),
  EmailServices.layerFrom<never>(),
  DocumentServices.layerFrom<never>(),
);

export const Servers = Layer.merge(
  EmailServices.layerFrom(gmail),
  DocumentServices.layerFrom(googleDocuments),
).pipe(Layer.provideMerge(McpServers.layer));

export const searchAt = (at: Parameters<typeof Parallel.layerAt>[0]) =>
  Layer.fresh(Search.layer.pipe(Layer.provideMerge(ParallelSearch))).pipe(
    Layer.provideMerge(Parallel.layerAt(at)),
  );

export const ServerSearch = searchAt({ freeSearch: "http://127.0.0.1:9/mcp" });

export const connectBot = Effect.flatMap(Telegram, ({ connect }) =>
  connect({ token: Redacted.make("123:working"), username: "lumkin_bot" }),
);

export const AppsToTalkIn = MemberChannels.pipe(
  Layer.provideMerge(Layer.merge(Telegram.layer, WhatsApp.layer)),
);

export const channelsWith = <E, R>(telegram: Layer.Layer<Telegram, E, R>) =>
  Layer.mergeAll(
    fileSourcesFrom<Telegram | WhatsApp>(telegramFiles, whatsAppFiles),
    VisitorAccounts,
    MemberChannels,
  ).pipe(Layer.provideMerge(Layer.merge(telegram, WhatsApp.layer)));

export const LocalGoogle = Google.layer.pipe(Layer.provideMerge(GoogleSetup.layer));

export const BundledClaudeCode = ClaudeCode.layer.pipe(Layer.provide(ClaudeExecutable.layer));

export const ServerCalendars = OnlyOwnCalendars.pipe(Layer.provide(toListeners));

export const ServerTranscription = Layer.mergeAll(
  Cloudflare.layer,
  TranscriptionProblem.layer,
  LocalTranscription.layer.pipe(Layer.provideMerge(TranscriptionModels.layer)),
);

export const ServerEmbedding = Embedding.layer.pipe(Layer.provide(EmbeddingModel.layer));

export const ServerBackups = Backups.layer.pipe(Layer.provide(Restic.layerAt(restic)));

export const ServerConnectors = MemberConnectors.pipe(
  Layer.provideMerge(ServerBackups),
  Layer.provide([toListeners, MemberTranscribers]),
);

const NoKernel = Kernel.layerAt("http://127.0.0.1:9");

export const ServerNooks = Layer.mergeAll(
  NookChanges.layer,
  NookDatabases.layer,
  NookProcesses.layer,
  Credentials.layer,
  Browsers.pipe(
    Layer.provide([SharedBrowsing, Online.layerMemory, toListeners]),
    Layer.provideMerge(Chrome.layerPlaywrights),
    Layer.provideMerge(NoKernel),
  ),
);

export const ForScripts = Layer.mergeAll(MainWorkspace, ServerNooks, toListeners);

export const serverDatabase = (
  telegramUrl?: string,
  mtproto?: typeof Mtproto.layer,
  google = LocalGoogle,
) =>
  ServerConnectors.pipe(
    Layer.provideMerge(Models.layer),
    Layer.provide(ClaudeConversations.layer()),
    Layer.provideMerge(
      Layer.mergeAll(
        ChatGpt.layer,
        OpenAiApi.layer,
        ModelKeys.layer,
        AnthropicApi.layer,
        ClaudePlan.layer,
        ServerTranscription,
        ServerEmbedding,
        Places.layer,
        ServerSearch,
        Servers.pipe(Layer.provideMerge(google)),
        BundledClaudeCode,
        Online.layerMemory,
        NoSnapshots,
        ServerCalendars,
        ServerNooks,
        channelsWith(
          telegramUrl === undefined ? Telegram.layer : Telegram.layerAt(telegramUrl, mtproto),
        ),
      ),
    ),
    Layer.provideMerge(Layer.merge(Database, ApplePush.layer)),
  );

export const ServerDatabase = serverDatabase();
