import { Effect, Option } from "effect";

import { AnthropicApi, providerName } from "#connections/anthropic-api.ts";
import { anthropic, effortFor, strongestClaudeModel } from "#model/model.ts";
import type { ModelSource } from "./source.ts";

export const anthropicApi: ModelSource<AnthropicApi> = {
  name: providerName,
  strongestModel: strongestClaudeModel,
  isConnected: Effect.flatMap(AnthropicApi, ({ connection }) =>
    Effect.map(connection, Option.isSome),
  ),
  forget: Effect.flatMap(AnthropicApi, ({ forget }) => forget),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const connection = Option.getOrThrow(yield* (yield* AnthropicApi).connection);
      const model = name || connection.model;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: anthropic({
          model,
          contextWindow: model === connection.model ? connection.contextWindow : undefined,
          apiKey: connection.key,
          apiUrl: connection.url,
          effort,
        }),
      };
    }),
};
