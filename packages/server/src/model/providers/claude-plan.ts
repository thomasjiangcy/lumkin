import { Array as Arr, Effect, Layer, Option } from "effect";

import { ClaudeConversations, claudePlan as claudeCode } from "#claude-code/model.ts";
import { ClaudePlan, providerName } from "#connections/claude-plan.ts";
import { effortFor, smallClaudeModel, strongestClaudeModel } from "#model/model.ts";
import { type ModelSource, NotListed } from "./source.ts";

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
  list: Effect.flatMap(ClaudeConversations, ({ models }) => models).pipe(
    Effect.map((models) =>
      Arr.dedupeWith(
        models.map(({ value, resolvedModel, supportedEffortLevels }) => ({
          name: resolvedModel ?? value,
          efforts: supportedEffortLevels ?? [],
        })),
        (one, other) => one.name === other.name,
      ),
    ),
    Effect.mapError((cause) => new NotListed({ cause })),
  ),
};
