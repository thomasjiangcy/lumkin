import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { Layer, type Redacted } from "effect";

import type { ReasoningEffort } from "@lumkin/api";

export const layer = (options: {
  readonly model: string;
  readonly apiKey: Redacted.Redacted;
  readonly apiUrl?: string | undefined;
  readonly effort?: typeof ReasoningEffort.Type | undefined;
}) =>
  AnthropicLanguageModel.layer({
    model: options.model,
    config: {
      cache_control: { type: "ephemeral" },
      ...(options.effort === undefined ? {} : { output_config: { effort: options.effort } }),
    },
  }).pipe(Layer.provide(AnthropicClient.layer({ apiKey: options.apiKey, apiUrl: options.apiUrl })));
