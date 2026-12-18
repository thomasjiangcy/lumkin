import { Config, Effect, Layer, Option } from "effect";
import type { SqlClient } from "effect/sql";

import type { Claim } from "#thread/claims.ts";
import { Instructions, instructions, step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import { work } from "#thread/worker.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import { Environments } from "#environment/environments.ts";
import type { FileStore } from "#files/store.ts";
import { CurrentThread } from "#claude-code/model.ts";
import { connected, Models } from "#model/models.ts";
import { providerWords } from "@lumkin/api";
import type { ModelConnections } from "#model/providers.ts";
import { McpServers } from "#mcp/servers.ts";
import { Search } from "#search/search.ts";
import { Telegram } from "#connections/telegram.ts";
import { FileSources } from "#files/sources.ts";
import { telegramFiles } from "#telegram/files.ts";
import { servicesIndex } from "#tools/codemode.ts";
import { ToolRegistry, toolsFor } from "#tools/registry.ts";

const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const environments = yield* Environments;
  const environment = yield* environments.forThread(claim.threadId);
  const search = yield* Search;
  const mcp = yield* McpServers;
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    return yield* Effect.die(new Error("No model is connected"));
  }

  const index = yield* servicesIndex;
  const bot = yield* Effect.flatMap(Telegram, (telegram) => Effect.orDie(telegram.bot));
  const sources = FileSources.of({ telegram: yield* telegramFiles });
  const services = yield* Effect.context<
    SqlClient.SqlClient | Wakeup | Updates | FileStore | ModelConnections | Models
  >();

  return yield* step(claim).pipe(
    Effect.provideService(ToolRegistry, toolsFor(search, mcp, environment, sources, services)),
    Effect.provideService(
      Instructions,
      [
        instructions,
        `You think with ${model.value.name}, through the owner's ${providerWords[model.value.provider]}.`,
        index,
        Option.match(bot, {
          onNone: () => "",
          onSome: ({ username }) =>
            `The owner connected their Telegram bot, @${username}. Connecting "telegram" again replaces it, so only do that when they want a different bot.`,
        }),
      ]
        .filter((part) => part !== "")
        .join("\n\n"),
    ),
    Effect.provide(model.value.layer),
    Effect.provideService(CurrentThread, claim.threadId),
  );
});

export const Workers = Layer.effectDiscard(
  Effect.gen(function* () {
    const models = yield* Models;
    const ready = Effect.provideService(connected, Models, models);
    const workers = Array.from({ length: yield* count }, () => work(stepWithTools, ready));

    yield* Effect.forkScoped(Effect.all(workers, { concurrency: "unbounded", discard: true }));
  }),
).pipe(Layer.provide(Summaries.layerMemory));
