import { Effect, Option } from "effect";

import { type ModelProvider, providerWords } from "@lumkin/api";
import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { OpenAiApi } from "#connections/openai-api.ts";

export type Provider = typeof ModelProvider.Type;

export const connectedResult = (provider: Provider) =>
  `The owner connected their ${providerWords[provider]}, which you think with from now on.`;

export type ModelConnections = ChatGpt | OpenAiApi | AnthropicApi | ClaudePlan;

export const connectedProviders = Effect.gen(function* () {
  const openAi = yield* Effect.flatMap(OpenAiApi, ({ connection }) => connection);
  const anthropic = yield* Effect.flatMap(AnthropicApi, ({ connection }) => connection);
  const claude = yield* Effect.flatMap(ClaudePlan, ({ connection }) => connection);
  const chatGpt = yield* Effect.flatMap(ChatGpt, ({ signedIn }) => signedIn);

  return [
    ...(Option.isSome(openAi) ? (["openai_api"] as const) : []),
    ...(Option.isSome(anthropic) ? (["anthropic_api"] as const) : []),
    ...(Option.isSome(claude) ? (["claude_plan"] as const) : []),
    ...(chatGpt ? (["chatgpt_plan"] as const) : []),
  ];
});
