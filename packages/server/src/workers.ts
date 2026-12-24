import { Config, Effect, Exit, Layer, Option } from "effect";
import type { SqlClient } from "effect/sql";

import type { CalendarServices } from "#calendar/services.ts";
import type { CalendarSync } from "#calendar/sync.ts";
import type { Cloudflare } from "#connections/cloudflare.ts";
import type { Google } from "#connections/google.ts";
import type { GoogleSetup } from "#connections/google-setup.ts";
import type { Parallel } from "#connections/parallel.ts";
import type { Telegram } from "#connections/telegram.ts";
import type { Control } from "#control/control.ts";
import { isOperator } from "#control/members.ts";
import { Environments } from "#environment/environments.ts";
import { FileSources } from "#files/sources.ts";
import type { FileStore } from "#files/store.ts";
import type { Online } from "#machines/online.ts";
import { McpServers } from "#mcp/servers.ts";
import type { Member } from "#member/member.ts";
import { CurrentThread } from "#model/model.ts";
import { connected, Models } from "#model/models.ts";
import { type ModelConnections, providerNames } from "#model/providers.ts";
import { labelSpansWith } from "#model/span-labels.ts";
import { Search } from "#search/search.ts";
import { telegramSection } from "#telegram/instructions.ts";
import type { Claim } from "#thread/claims.ts";
import { identityIn } from "#thread/instructions.ts";
import { inGroup, kindOf } from "#thread/kind.ts";
import type { Sections } from "#prompt/sections.ts";
import { Instructions, step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import { LoadedFiles } from "#thread/loaded-files.ts";
import { work } from "#thread/worker.ts";
import { scriptTools } from "#tools/codemode.ts";
import { ToolRegistry, toolsFor } from "#tools/registry.ts";
import type { Updates } from "#updates.ts";

const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const kind = yield* kindOf(claim.threadId);
  const environments = yield* Environments;
  const environment = yield* environments.forThread(claim.threadId);
  const search = yield* Search;
  const mcp = yield* McpServers;
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    return yield* Effect.die(new Error("No model is connected"));
  }

  const { name, effort, provider } = model.value;
  const thinking = `You think with ${name}${effort === undefined ? "" : ` at ${effort} effort`}`;
  const instructions: Sections = inGroup(kind)
    ? [identityIn(kind), { name: "Model", text: `${thinking}.` }]
    : [
        identityIn(kind),
        { name: "Model", text: `${thinking}, through the owner's ${providerNames[provider]}.` },
        ...(yield* scriptTools),
        ...(yield* telegramSection),
      ];
  const sources = yield* FileSources;
  const services = yield* Effect.context<
    | SqlClient.SqlClient
    | Wakeup
    | Updates
    | CalendarServices
    | CalendarSync
    | FileStore
    | ModelConnections
    | Models
    | Cloudflare
    | Google
    | GoogleSetup
    | Online
    | Parallel
    | Telegram
    | Control
    | Member
  >();

  const { forget } = yield* LoadedFiles;

  return yield* step(claim).pipe(
    Effect.onExit((exit) =>
      Exit.isSuccess(exit) && exit.value === "continue" ? Effect.void : forget(claim.threadId),
    ),
    Effect.provideService(
      ToolRegistry,
      toolsFor(kind, yield* isOperator, search, mcp, environment, sources, services),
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
