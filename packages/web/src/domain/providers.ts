import { Schema } from "effect";

import type { ModelProvider, TranscriptionService } from "@lumkin/api/providers.ts";
import { connectionName, servicesIn } from "@lumkin/words/services.ts";
import { words } from "#words.ts";

export const Provider = Schema.Literals(["openai", "anthropic", "google"]);
export type Provider = typeof Provider.Type;

export const providerNames: Readonly<Record<Provider, string>> = {
  openai: words.servicesOpenaiApi,
  anthropic: words.servicesAnthropicApi,
  google: words.servicesGoogle,
};

type Connection = typeof ModelProvider.Type;

export const services = servicesIn(words);

export const connectionNames: Readonly<Record<Connection, string>> = {
  claude_plan: connectionName(words, "claude_plan"),
  chatgpt_plan: connectionName(words, "chatgpt_plan"),
  anthropic_api: connectionName(words, "anthropic_api"),
  openai_api: connectionName(words, "openai_api"),
  google_api: connectionName(words, "google_api"),
};

export const providerOf: Readonly<Record<Connection, Provider>> = {
  claude_plan: "anthropic",
  chatgpt_plan: "openai",
  anthropic_api: "anthropic",
  openai_api: "openai",
  google_api: "google",
};

export { onPlan } from "@lumkin/words/services.ts";

export const transcriptionServices: Readonly<
  Record<typeof TranscriptionService.Type, { readonly name: string; readonly site: string }>
> = {
  cloudflare_workers_ai: { name: words.servicesCloudflare, site: "https://dash.cloudflare.com" },
};
