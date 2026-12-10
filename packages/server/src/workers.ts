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
import { servicesIndex } from "#tools/codemode.ts";
import { ToolRegistry, toolsFor } from "#tools/registry.ts";

/** How many threads are worked on at once. */
const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

/** One step, with the model connected now, and tools for the thread's environment, if it has one. */
const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const environments = yield* Environments;
  const environment = yield* environments.forThread(claim.threadId);
  const search = yield* Search;
  const mcp = yield* McpServers;
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    // Only claimed while one was, so it was forgotten since. Failing ends the turn.
    return yield* Effect.die(new Error("No model is connected"));
  }

  const index = yield* servicesIndex;
  const services = yield* Effect.context<
    SqlClient.SqlClient | Wakeup | Updates | FileStore | ModelConnections | Models
  >();

  return yield* step(claim).pipe(
    Effect.provideService(ToolRegistry, toolsFor(search, mcp, environment, services)),
    Effect.provideService(
      Instructions,
      [
        instructions,
        `You think with ${model.value.name}, through the owner's ${providerWords[model.value.provider]}.`,
        index,
      ]
        .filter((part) => part !== "")
        .join("\n\n"),
    ),
    Effect.provide(model.value.layer),
    Effect.provideService(CurrentThread, claim.threadId),
  );
});

/** Takes messages from the queue and works on their threads, until the server stops. */
export const Workers = Layer.effectDiscard(
  Effect.gen(function* () {
    const models = yield* Models;
    const ready = Effect.provideService(connected, Models, models);
    const workers = Array.from({ length: yield* count }, () => work(stepWithTools, ready));

    yield* Effect.forkScoped(Effect.all(workers, { concurrency: "unbounded", discard: true }));
  }),
  // Summaries made in the background are held for whichever worker takes the thread next.
).pipe(Layer.provide(Summaries.layerMemory));
