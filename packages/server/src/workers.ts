import { Config, Effect, Layer, Option } from "effect";
import type { SqlClient } from "effect/sql";

import type { Claim } from "#thread/claims.ts";
import { Instructions, instructions, step } from "#thread/step.ts";
import { Summaries } from "#thread/summaries.ts";
import { work } from "#thread/worker.ts";
import { mainThread } from "#thread/threads.ts";
import type { Wakeup } from "#thread/wakeup.ts";
import type { Updates } from "#updates.ts";
import { Environments } from "#environment/environments.ts";
import { CurrentThread } from "#claude-code/model.ts";
import { connected, Models } from "#model/models.ts";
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
  const main = claim.threadId === (yield* mainThread());
  const threads = yield* Effect.context<SqlClient.SqlClient | Wakeup | Updates>();

  return yield* step(claim).pipe(
    Effect.provideService(
      ToolRegistry,
      toolsFor(search, mcp, environment, main ? Option.some(threads) : Option.none()),
    ),
    Effect.provideService(
      Instructions,
      index === "" ? instructions : `${instructions}\n\n${index}`,
    ),
    Effect.provide(model.value),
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
