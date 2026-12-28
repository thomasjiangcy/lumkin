import { Config, Effect, Exit, Layer, Option } from "effect";
import type { SqlClient } from "effect/sql";

import { onlyReads } from "#automations/automations.ts";
import type { CalendarServices } from "#calendar/services.ts";
import type { CalendarSync } from "#calendar/sync.ts";
import type { ApplePush } from "#connections/apple-push.ts";
import { connectorInstructions, Connectors } from "#connections/connectors.ts";
import type { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import type { EmailServices } from "#email/services.ts";
import type { Embedding } from "#embedding/embedding.ts";
import { Environments } from "#environment/environments.ts";
import { FileSources } from "#files/sources.ts";
import { lookIn } from "#looks/looks.ts";
import type { FileStore } from "#files/store.ts";
import type { Online } from "#machines/online.ts";
import { McpServers } from "#mcp/servers.ts";
import type { Member } from "#member/member.ts";
import { CurrentThread } from "#model/model.ts";
import { connected, Models } from "#model/models.ts";
import type { ModelConnections } from "#model/providers.ts";
import { labelSpansWith } from "#model/span-labels.ts";
import { Search } from "#search/search.ts";
import type { Claim } from "#thread/claims.ts";
import { instructionsIn } from "#thread/instructions.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import type { Sections } from "#prompt/sections.ts";
import { Instructions, step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { work } from "#thread/worker.ts";
import { scriptTools } from "#tools/codemode.ts";
import { ToolRegistry, toolsFor, toolsForLook } from "#tools/registry.ts";
import type { Updates } from "#updates.ts";

const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const kind = yield* kindOf(claim.threadId);
  const readOnly = yield* onlyReads(claim.threadId);
  const environments = yield* Environments;
  const environment = yield* environments.forThread(claim.threadId);
  const search = yield* Search;
  const mcp = yield* McpServers;
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    return yield* Effect.die(new Error("No model is connected"));
  }

  const instructions: Sections = inGroup(kind)
    ? instructionsIn(kind, readOnly)
    : [
        ...instructionsIn(kind, readOnly),
        ...(yield* scriptTools(readOnly)),
        ...(yield* connectorInstructions),
      ];
  const connectors = yield* Connectors;
  const sources = yield* FileSources;
  const services = yield* Effect.context<
    | ApplePush
    | SqlClient.SqlClient
    | Wakeup
    | Updates
    | CalendarServices
    | CalendarSync
    | EmailServices
    | Embedding
    | FileStore
    | ModelConnections
    | Models
    | Online
    | Control
    | Member
  >();

  const tools = toolsFor(
    kind,
    readOnly,
    yield* isOperator,
    search,
    mcp,
    environment,
    sources,
    connectors,
    services,
  );
  const { forget } = yield* LoadedFiles;

  return yield* step(claim).pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit) && exit.value === "continue" ? Effect.void : forget(claim.threadId),
    ),
    Effect.provideService(
      ToolRegistry,
      Option.match(yield* lookIn(claim.threadId), {
        onNone: () => tools,
        onSome: (look) => toolsForLook(tools, look, services),
      }),
    ),
    Effect.provideService(Instructions, instructions),
    Effect.provide(model.value.layer),
    Effect.provideService(CurrentThread, claim.threadId),
    labelSpansWith(claim.threadId),
  );
});

export const Workers = Layer.effectDiscard(
  Effect.gen(function* () {
    const models = yield* Models;
    const ready = Effect.provideService(connected, Models, models);
    const workers = Array.from({ length: yield* count }, () => work(stepWithTools, ready));

    yield* Effect.forkScoped(Effect.all(workers, { concurrency: "unbounded", discard: true }));
  }),
).pipe(Layer.provide([Summaries.layerMemory, LoadedFiles.layerMemory]));
