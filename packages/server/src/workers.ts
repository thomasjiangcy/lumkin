import { Config, Effect, Exit, Layer, Option } from "effect";
import type { SqlClient } from "effect/sql";

import { onlyReads } from "#automations/automations.ts";
import { modelLentTo } from "#automations/lent.ts";
import type { Backups } from "#backups/backups.ts";
import type { BrowserPages } from "#browser/pages.ts";
import type { CalendarServices } from "#calendar/services.ts";
import type { CalendarSync } from "#calendar/sync.ts";
import type { ApplePush } from "#connections/apple-push.ts";
import { connectorInstructions, Connectors } from "#connections/connectors.ts";
import type { Credentials } from "#credentials/credentials.ts";
import type { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import type { DocumentServices } from "#documents/services.ts";
import type { EmailServices } from "#email/services.ts";
import type { Embedding } from "#embedding/embedding.ts";
import { Environments } from "#environment/environments.ts";
import type { Workspaces } from "#environment/workspaces.ts";
import { FileSources } from "#files/sources.ts";
import { lookIn } from "#looks/looks.ts";
import type { FileStore } from "#files/store.ts";
import type { Online } from "#machines/online.ts";
import { appearanceSection } from "#appearance/appearance.ts";
import { McpServers } from "#mcp/servers.ts";
import type { Member } from "#member/member.ts";
import { CurrentThread, LentBy } from "#model/model.ts";
import { type AnswersFrom, connected, Models } from "#model/models.ts";
import type { ModelConnections } from "#model/providers.ts";
import { labelSpansWith } from "#model/span-labels.ts";
import { Search } from "#search/search.ts";
import type { Claim } from "#thread/claims.ts";
import { type Chat, instructionsIn } from "#thread/instructions.ts";
import type { Channels } from "#external/channel.ts";
import { groupChatOf, inGroup, isAutomation, kindOf } from "#thread/kind.ts";
import { type Build, buildIn, isOver } from "#nooks/builds.ts";
import { isPrivate, isStillTheirs, keepsDraft, takeUp } from "#nooks/building.ts";
import { nookInstructions } from "#nooks/instructions.ts";
import { keepsNooks } from "#nooks/nooks.ts";
import { offersSection } from "#offers/instructions.ts";
import { offerableIn } from "#offers/offerable.ts";
import type { Sections } from "#prompt/sections.ts";
import { privateLookInstructions } from "#sharing/instructions.ts";
import { hasLookedEnough, isPrivateLook } from "#sharing/looks.ts";
import type { SnapshotPackages } from "#snapshots/packages.ts";
import { Instructions, step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { work } from "#thread/worker.ts";
import { scriptTools } from "#tools/codemode.ts";
import {
  type NookServices,
  type RegisteredTool,
  ToolRegistry,
  toolsFor,
  toolsForLook,
  toolsForNook,
  toolsForPrivateLook,
} from "#tools/registry.ts";
import type { Updates } from "#updates.ts";
import { workInstructions } from "#work/instructions.ts";
import { toolsForWork, type WorkServices } from "#work/tools.ts";
import { workspaceOf } from "#work/workspace.ts";

const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

type Ready = {
  readonly tools: ReadonlyArray<RegisteredTool>;
  readonly instructions: Sections;
  readonly model: AnswersFrom;
  readonly lentBy?: string;
};

const everydayModel = Effect.gen(function* () {
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    return yield* Effect.die(new Error("No model is connected"));
  }
  return model.value.layer;
});

const readyForNook = Effect.fnUntraced(function* (threadId: string, build: Build) {
  const { chosen } = yield* Models;
  const { forThread } = yield* Environments;
  const services = yield* Effect.context<NookServices>();

  yield* takeUp(build);

  return {
    tools: toolsForNook(
      yield* forThread(threadId),
      { searchesChats: yield* isPrivate(build) },
      services,
    ),
    instructions: yield* nookInstructions(build),
    model: Option.getOrUndefined(yield* chosen(build.model)) ?? (yield* everydayModel),
  } satisfies Ready;
});

const readyForPrivateLook = Effect.gen(function* () {
  const services = yield* Effect.context<
    | ApplePush
    | Channels
    | CalendarServices
    | CalendarSync
    | Control
    | EmailServices
    | DocumentServices
    | Embedding
    | Member
    | SqlClient.SqlClient
    | Updates
    | Wakeup
  >();

  return {
    tools: toolsForPrivateLook(services),
    instructions: privateLookInstructions,
    model: yield* everydayModel,
  } satisfies Ready;
});

const readyForWork = Effect.fnUntraced(function* (threadId: string) {
  const services = yield* Effect.context<WorkServices>();

  return {
    tools: toolsForWork(yield* workspaceOf(threadId), services),
    instructions: yield* workInstructions(threadId),
    model: yield* everydayModel,
  } satisfies Ready;
});

const readyForChat = Effect.fnUntraced(function* (threadId: string, kind: Chat) {
  const readOnly = yield* onlyReads(threadId);
  const look = yield* lookIn(threadId);
  const changesNooks = !isAutomation(kind)
    ? "asked-for"
    : inGroup(kind) || (readOnly && Option.isNone(look))
      ? "none"
      : "kept-updated";
  const { forThread } = yield* Environments;
  const environment = yield* forThread(threadId);
  const search = yield* Search;
  const mcp = yield* McpServers;
  const groupChat = yield* groupChatOf(threadId);
  const lent =
    kind === "shared-automation" && groupChat !== undefined
      ? yield* modelLentTo(threadId, groupChat)
      : undefined;

  const group = Option.isNone(look) ? groupChat : undefined;
  const forGroup =
    group === undefined ? [] : yield* scriptTools({ readOnly, changes: changesNooks, group });
  const holds = Option.exists(look, ({ group }) => !group);
  const offerable = isAutomation(kind) && !holds ? [] : yield* offerableIn(threadId, kind);
  const instructions: Sections = inGroup(kind)
    ? [...instructionsIn(kind, readOnly), ...forGroup, ...offersSection(offerable)]
    : [
        ...instructionsIn(kind, readOnly, {
          keepsNooks: changesNooks === "kept-updated" && (yield* keepsNooks),
        }),
        ...(yield* Effect.orDie(appearanceSection)),
        ...(yield* scriptTools({ readOnly, changes: changesNooks })),
        ...(yield* connectorInstructions),
        ...(holds ? [] : offersSection(offerable)),
      ];
  const connectors = yield* Connectors;
  const sources = yield* FileSources;
  const services = yield* Effect.context<
    | ApplePush
    | Channels
    | BrowserPages
    | SnapshotPackages
    | Workspaces
    | SqlClient.SqlClient
    | Wakeup
    | Updates
    | CalendarServices
    | CalendarSync
    | EmailServices
    | DocumentServices
    | Embedding
    | FileStore
    | ModelConnections
    | Models
    | Online
    | Backups
    | Control
    | Credentials
    | Member
    | NookServices
  >();

  const tools = toolsFor(
    kind,
    readOnly,
    {
      operator: yield* isOperator,
      changesNooks,
      groupWithNooks: forGroup.length === 0 ? undefined : group,
    },
    search,
    mcp,
    environment,
    sources,
    connectors,
    services,
  );

  return {
    tools: Option.match(look, {
      onNone: () => tools,
      onSome: (look) => toolsForLook(tools, look, offerable, services),
    }),
    instructions,
    ...(lent ?? { model: yield* everydayModel }),
  } satisfies Ready;
});

const stepIn = Effect.fnUntraced(function* (claim: Claim, build: Build | undefined) {
  const { threadId } = claim;
  const looksPrivately = yield* isPrivateLook(threadId);

  if (looksPrivately && (yield* hasLookedEnough(threadId))) {
    return "done" as const;
  }
  const kind = yield* kindOf(threadId);
  const { tools, instructions, model, lentBy }: Ready = yield* looksPrivately
    ? readyForPrivateLook
    : build !== undefined
      ? readyForNook(threadId, build)
      : kind === "work"
        ? readyForWork(threadId)
        : readyForChat(threadId, kind);
  const { forget } = yield* LoadedFiles;

  const outcome = yield* step(claim).pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit) && exit.value === "continue" ? Effect.void : forget(threadId),
    ),
    Effect.provideService(ToolRegistry, tools),
    Effect.provideService(Instructions, instructions),
    Effect.provide(model),
    Effect.provideService(CurrentThread, threadId),
    Effect.provideService(LentBy, lentBy),
    labelSpansWith(threadId),
  );

  return outcome === "continue" && build !== undefined && (yield* isOver(threadId))
    ? "done"
    : outcome;
});

const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const build = Option.getOrUndefined(yield* buildIn(claim.threadId));

  if (build === undefined) {
    return yield* stepIn(claim, build);
  }
  if (!(yield* isStillTheirs(build))) {
    return "done";
  }
  return yield* Effect.onExit(stepIn(claim, build), () => keepsDraft(build));
});

export const Workers = Layer.effectDiscard(
  Effect.gen(function* () {
    const models = yield* Models;
    const ready = Effect.provideService(connected, Models, models);
    const workers = Array.from({ length: yield* count }, () => work(stepWithTools, ready));

    yield* Effect.forkScoped(Effect.all(workers, { concurrency: "unbounded", discard: true }));
  }),
).pipe(Layer.provide([Summaries.layerMemory, LoadedFiles.layerMemory]));
