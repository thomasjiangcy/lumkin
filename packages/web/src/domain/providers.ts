import { Schema } from "effect";

import type { ModelProvider, TranscriptionService } from "@lumkin/api/providers.ts";
import { servicesIn } from "@lumkin/words/failures.ts";
import { words } from "#words.ts";

export const Provider = Schema.Literals(["openai", "anthropic"]);
export type Provider = typeof Provider.Type;

export const providerNames: Readonly<Record<Provider, string>> = {
  openai: words.servicesOpenaiApi,
  anthropic: words.servicesAnthropicApi,
};

type Connection = typeof ModelProvider.Type;

export const services = servicesIn(words);

export const connectionNames: Readonly<Record<Connection, string>> = {
  claude_plan: words.namesPlan({ service: services.claude_plan }),
  chatgpt_plan: words.namesPlan({ service: services.chatgpt_plan }),
  anthropic_api: words.namesApi({ service: services.anthropic_api }),
  openai_api: words.namesApi({ service: services.openai_api }),
};

export const providerOf: Readonly<Record<Connection, Provider>> = {
  claude_plan: "anthropic",
  chatgpt_plan: "openai",
  anthropic_api: "anthropic",
  openai_api: "openai",
};

export const onPlan: ReadonlySet<Connection> = new Set(["claude_plan", "chatgpt_plan"]);

export const transcriptionServices: Readonly<
  Record<typeof TranscriptionService.Type, { readonly name: string; readonly site: string }>
> = {
  cloudflare_workers_ai: { name: words.servicesCloudflare, site: "https://dash.cloudflare.com" },
};
