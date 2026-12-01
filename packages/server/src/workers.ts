import { Config, Effect, Layer, Option } from "effect";

import type { Claim } from "#thread/claims.ts";
import { step } from "#thread/step.ts";
import { inMemory as Summaries } from "#thread/summaries.ts";
import { work } from "#thread/worker.ts";
import { Environments } from "#environment/environments.ts";
import { Model } from "#model/model.ts";
import { ToolRegistry, toolsIn } from "#tools/registry.ts";

/** How many threads are worked on at once. */
const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

/** One step, with the tools for the thread's environment, if it has one. */
const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const environments = yield* Environments;
  const environment = yield* environments.forThread(claim.threadId);

  return yield* Option.match(environment, {
    onNone: () => step(claim),
    onSome: (environment) => Effect.provideService(step(claim), ToolRegistry, toolsIn(environment)),
  });
});

/** Takes messages from the queue and works on their threads, until the server stops. */
export const Workers = Layer.effectDiscard(
  Effect.gen(function* () {
    const { connected } = yield* Model;
    const workers = Array.from({ length: yield* count }, () => work(stepWithTools, connected));

    yield* Effect.forkScoped(Effect.all(workers, { concurrency: "unbounded", discard: true }));
  }),
  // Summaries made in the background are held for whichever worker takes the thread next.
).pipe(Layer.provide(Summaries));
