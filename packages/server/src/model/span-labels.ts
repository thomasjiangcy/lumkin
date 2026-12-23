import { Effect } from "effect";
import { Telemetry } from "effect/ai";

export const labelSpansWith = (thread: string) =>
  Effect.provideService(Telemetry.CurrentSpanTransformer, ({ span, response }) => {
    span.attribute("gen_ai.conversation.id", thread);

    for (const part of response) {
      if (part.type === "finish") {
        const { cacheRead, cacheWrite } = part.usage.inputTokens;

        if (cacheRead !== undefined) {
          span.attribute("gen_ai.usage.cache_read.input_tokens", cacheRead);
        }
        if (cacheWrite !== undefined) {
          span.attribute("gen_ai.usage.cache_creation.input_tokens", cacheWrite);
        }
      }
    }
  });
