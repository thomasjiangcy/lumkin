import { Schema } from "effect";

/** Who the model comes from. The owner picks one before connecting it. */
export const Provider = Schema.Literals(["openai", "anthropic"]);
export type Provider = typeof Provider.Type;

export const providerNames: Readonly<Record<Provider, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
};
