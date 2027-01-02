import type { ModelProvider } from "@lumkin/api/providers.ts";

import type { Words } from "./en.ts";

type Provider = typeof ModelProvider.Type;

export const servicesIn = (words: Words): Readonly<Record<Provider, string>> => ({
  claude_plan: words.servicesClaudePlan,
  chatgpt_plan: words.servicesChatgptPlan,
  anthropic_api: words.servicesAnthropicApi,
  openai_api: words.servicesOpenaiApi,
  google_api: words.servicesGoogle,
});

export const onPlan: ReadonlySet<Provider> = new Set(["claude_plan", "chatgpt_plan"]);

export const connectionName = (words: Words, provider: Provider) => {
  const service = servicesIn(words)[provider];

  return onPlan.has(provider) ? words.namesPlan({ service }) : words.namesApi({ service });
};
