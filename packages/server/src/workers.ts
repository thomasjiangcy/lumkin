import { Config, Effect, Layer, Option } from "effect";

import type { Claim } from "#thread/claims.ts";
import { step } from "#thread/step.ts";
import { inMemory as Summaries } from "#thread/summaries.ts";
import { work } from "#thread/worker.ts";
import { Environments } from "#environment/environments.ts";
import { CurrentThread } from "#claude-code/model.ts";
import { connected, Models } from "#model/models.ts";
import { ToolRegistry, toolsIn } from "#tools/registry.ts";

/** How many threads are worked on at once. */
const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

/**
 * One step, with the model connected now and the tools for the thread's environment, if it has
 * one.
 */
const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const environments = yield* Environments;
  const environment = yield* environments.forThread(claim.threadId);
  const model = yield* Effect.flatMap(Models, ({ current }) => current);

  if (Option.isNone(model)) {
    // Only claimed while one was, so it was forgotten since. Failing ends the turn.
    return yield* Effect.die(new Error("No model is connected"));
  }

  return yield* Option.match(environment, {
    onNone: () => step(claim),
    onSome: (environment) => Effect.provideService(step(claim), ToolRegistry, toolsIn(environment)),
  }).pipe(Effect.provide(model.value), Effect.provideService(CurrentThread, claim.threadId));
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
).pipe(Layer.provide(Summaries));
