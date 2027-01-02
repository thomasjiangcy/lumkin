import { Effect, Option } from "effect";

import { OpenAiApi, providerName } from "#connections/openai-api.ts";
import { effortFor, openAi } from "#model/model.ts";
import type { ModelSource } from "./source.ts";

export const openAiApi: ModelSource<OpenAiApi> = {
  name: providerName,
  isConnected: Effect.flatMap(OpenAiApi, ({ connection }) => Effect.map(connection, Option.isSome)),
  forget: Effect.flatMap(OpenAiApi, ({ forget }) => forget),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const connection = Option.getOrThrow(yield* (yield* OpenAiApi).connection);
      const model = name || connection.model;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: openAi({
          model,
          contextWindow: model === connection.model ? connection.contextWindow : undefined,
          apiKey: connection.key,
          apiUrl: connection.url,
          reasoning: effort === undefined ? undefined : { effort },
        }),
      };
    }),
};
