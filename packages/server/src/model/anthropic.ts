import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { Effect, Layer, type Redacted } from "effect";

import type { ReasoningEffort } from "@lumkin/api";

const cached = { type: "ephemeral" } as const;

const cachingInstructions = (client: AnthropicClient.Service): AnthropicClient.Service => ({
  ...client,
  createMessageStream: ({ payload, ...rest }) => {
    const { system } = payload;

    return client.createMessageStream({
      ...rest,
      payload:
        system === undefined || typeof system === "string"
          ? payload
          : {
              ...payload,
              system: system.map((block, index) =>
                index === 0 ? { ...block, cache_control: cached } : block,
              ),
            },
    });
  },
});

export const layer = (options: {
  readonly model: string;
  readonly apiKey: Redacted.Redacted;
  readonly apiUrl?: string | undefined;
  readonly effort?: typeof ReasoningEffort.Type | undefined;
}) =>
  AnthropicLanguageModel.layer({
    model: options.model,
    config: {
      cache_control: cached,
      ...(options.effort === undefined ? {} : { output_config: { effort: options.effort } }),
    },
  }).pipe(
    Layer.provide(
      Layer.effect(
        AnthropicClient.AnthropicClient,
        Effect.map(
          AnthropicClient.make({ apiKey: options.apiKey, apiUrl: options.apiUrl }),
          cachingInstructions,
        ),
      ),
    ),
  );
