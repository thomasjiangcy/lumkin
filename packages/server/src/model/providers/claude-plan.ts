import { Effect, Layer, Option } from "effect";

import { ClaudeConversations, claudePlan as claudeCode } from "#claude-code/model.ts";
import { ClaudePlan, providerName } from "#connections/claude-plan.ts";
import { effortFor, smallClaudeModel, strongestClaudeModel } from "#model/model.ts";
import type { ModelSource } from "./source.ts";

export const claudePlan: ModelSource<ClaudePlan, ClaudeConversations> = {
  name: providerName,
  smallModel: smallClaudeModel,
  strongestModel: strongestClaudeModel,
  isConnected: Effect.flatMap(ClaudePlan, ({ connection }) =>
    Effect.map(connection, Option.isSome),
  ),
  forget: Effect.flatMap(ClaudePlan, ({ forget }) => forget),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const connection = Option.getOrThrow(yield* (yield* ClaudePlan).connection);
      const model = name || connection.model;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: claudeCode({ model, effort }).pipe(
          Layer.provide(Layer.succeed(ClaudeConversations, yield* ClaudeConversations)),
        ),
      };
    }),
  effortsOf: (model) =>
    Effect.gen(function* () {
      const listed = yield* (yield* ClaudeConversations).models;

      return listed.find(({ value, resolvedModel }) => value === model || resolvedModel === model)
        ?.supportedEffortLevels;
    }).pipe(Effect.mapError((error) => error.message)),
};
