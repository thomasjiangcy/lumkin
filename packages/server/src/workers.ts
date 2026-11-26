import { Config, Effect, Layer, Option } from "effect";

import type { Claim } from "#conversation/claims.ts";
import { step } from "#conversation/step.ts";
import { work } from "#conversation/worker.ts";
import { Environments } from "#environment/environments.ts";
import { ToolRegistry, toolsIn } from "#tools/registry.ts";

/** How many conversations are worked on at once. */
const count = Config.Int("LUMKIN_WORKERS").pipe(Config.withDefault(4));

/** One step, with the tools for the conversation's environment, if it has one. */
const stepWithTools = Effect.fnUntraced(function* (claim: Claim) {
  const environments = yield* Environments;
  const environment = yield* environments.forConversation(claim.conversationId);

  return yield* Option.match(environment, {
    onNone: () => step(claim),
    onSome: (environment) => Effect.provideService(step(claim), ToolRegistry, toolsIn(environment)),
  });
});

/** Takes messages from the inbox and works on their conversations, until the server stops. */
export const Workers = Layer.effectDiscard(
  Effect.gen(function* () {
    const workers = Array.from({ length: yield* count }, () => work(stepWithTools));

    yield* Effect.forkScoped(Effect.all(workers, { concurrency: "unbounded", discard: true }));
  }),
);
