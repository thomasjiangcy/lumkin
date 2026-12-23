import { Schema } from "effect";

import type { ModelProvider, TranscriptionProvider } from "@lumkin/api/providers.ts";

export const Provider = Schema.Literals(["openai", "anthropic"]);
export type Provider = typeof Provider.Type;

export const providerNames: Readonly<Record<Provider, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
};

type Connection = typeof ModelProvider.Type;

export const connectionNames: Readonly<Record<Connection, string>> = {
  claude_plan: "Claude plan",
  chatgpt_plan: "ChatGPT plan",
  anthropic_api: "Anthropic API",
  openai_api: "OpenAI API",
};

export const credentialNames: Readonly<Record<Connection, string>> = {
  ...connectionNames,
  anthropic_api: "Anthropic API key",
  openai_api: "OpenAI API key",
};

export const providerOf: Readonly<Record<Connection, Provider>> = {
  claude_plan: "anthropic",
  chatgpt_plan: "openai",
  anthropic_api: "anthropic",
  openai_api: "openai",
};

export const onPlan: ReadonlySet<Connection> = new Set(["claude_plan", "chatgpt_plan"]);

export const transcriptionServices: Readonly<
  Record<typeof TranscriptionProvider.Type, { readonly name: string; readonly site: string }>
> = {
  cloudflare_workers_ai: { name: "Cloudflare", site: "https://dash.cloudflare.com" },
};
