import { Effect, Option } from "effect";

import type { ModelProvider } from "@lumkin/api";
import { AnthropicApi, providerName as anthropicApiName } from "#connections/anthropic-api.ts";
import { ChatGpt, providerName as chatGptName } from "#connections/chatgpt.ts";
import { ClaudePlan, providerName as claudePlanName } from "#connections/claude-plan.ts";
import { OpenAiApi, providerName as openAiApiName } from "#connections/openai-api.ts";

export type Provider = typeof ModelProvider.Type;

export const providerNames: Readonly<Record<Provider, string>> = {
  claude_plan: claudePlanName,
  chatgpt_plan: chatGptName,
  anthropic_api: anthropicApiName,
  openai_api: openAiApiName,
};

export const onPlan: ReadonlySet<Provider> = new Set(["claude_plan", "chatgpt_plan"]);

export const connectedResult = (provider: Provider) =>
  `The owner connected their ${providerNames[provider]}, which you think with from now on.`;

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
