import { Effect } from "effect";

import { type KeyProvider, ModelProvider } from "@lumkin/api/providers.ts";
import type { ClaudeConversations } from "#claude-code/model.ts";
import type { AnthropicApi } from "#connections/anthropic-api.ts";
import type { ChatGpt } from "#connections/chatgpt.ts";
import type { ClaudePlan } from "#connections/claude-plan.ts";
import type { KeptKey, ModelKeys } from "#connections/model-keys.ts";
import type { OpenAiApi } from "#connections/openai-api.ts";
import { anthropicApi } from "./providers/anthropic-api.ts";
import { chatGptPlan } from "./providers/chatgpt-plan.ts";
import { claudePlan } from "./providers/claude-plan.ts";
import { googleApi, modelsWith as googleModelsWith } from "./providers/google-api.ts";
import { openAiApi } from "./providers/openai-api.ts";
import type { Listed, ModelSource, NotListed } from "./providers/source.ts";

export type Provider = typeof ModelProvider.Type;

export type ModelConnections = ChatGpt | OpenAiApi | AnthropicApi | ClaudePlan | ModelKeys;

export const providers: Readonly<
  Record<Provider, ModelSource<ModelConnections, ClaudeConversations>>
> = {
  claude_plan: claudePlan,
  chatgpt_plan: chatGptPlan,
  anthropic_api: anthropicApi,
  openai_api: openAiApi,
  google_api: googleApi,
};

export const listWith: Readonly<
  Record<typeof KeyProvider.Type, (key: KeptKey) => Effect.Effect<ReadonlyArray<Listed>, NotListed>>
> = { google_api: googleModelsWith };

export const forgetProvider = Effect.fn("providers.forget")(
  (provider: Provider) => providers[provider].forget,
);

export const connectedProviders = Effect.filter(
  ModelProvider.literals,
  (provider) => providers[provider].isConnected,
);
