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

const tiesThinkingToHistory = (model: string) => /claude-[a-z]+-5-\d\b/.test(model);

const droppingOutdatedThinking = (client: AnthropicClient.Service): AnthropicClient.Service => ({
  ...client,
  createMessageStream: ({ payload, params, ...rest }) =>
    client.createMessageStream(
      tiesThinkingToHistory(payload.model)
        ? {
            ...rest,
            params: {
              ...params,
              "anthropic-beta": [params?.["anthropic-beta"], "thinking-binding-controls-2026-08-01"]
                .filter(Boolean)
                .join(","),
            },
            payload: {
              ...payload,
              thinking: {
                type: "adaptive",
                block_binding: { prefix_mismatch_behavior: "drop_block" },
              },
            },
          }
        : { payload, params, ...rest },
    ),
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
      strictJsonSchema: false,
      ...(options.effort === undefined ? {} : { output_config: { effort: options.effort } }),
    },
  }).pipe(
    Layer.provide(
      Layer.effect(
        AnthropicClient.AnthropicClient,
        Effect.map(
          AnthropicClient.make({ apiKey: options.apiKey, apiUrl: options.apiUrl }),
          (client) => droppingOutdatedThinking(cachingInstructions(client)),
        ),
      ),
    ),
  );
