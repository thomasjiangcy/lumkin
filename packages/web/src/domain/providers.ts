import { Schema } from "effect";

export const Provider = Schema.Literals(["openai", "anthropic"]);
export type Provider = typeof Provider.Type;

export const providerNames: Readonly<Record<Provider, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
};
