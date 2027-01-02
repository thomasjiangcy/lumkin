import type { ReasoningEffort } from "@lumkin/api";
import type { ModelProvider } from "@lumkin/api/providers.ts";
import { capital } from "@lumkin/words/capital.ts";
import { words } from "#words.ts";
import { onPlan, services } from "./providers.ts";

type Effort = typeof ReasoningEffort.Type;

export const effortNames: Readonly<Record<Effort, string>> = {
  low: words.effortLow,
  medium: words.effortMedium,
  high: words.effortHigh,
  xhigh: words.effortXhigh,
  max: words.effortMax,
};

export const effortLabel = (effort: Effort) => capital(effortNames[effort]);

export const modelWords = (main: {
  readonly provider: typeof ModelProvider.Type;
  readonly label: string;
  readonly effort: Effort | null;
}) => {
  const { provider, label, effort } = main;
  const service = services[provider];
  const model =
    effort === null
      ? label
      : words.modelsCardModelAt({ model: label, effort: effortNames[effort] });

  return onPlan.has(provider)
    ? words.modelsCardOnPlan({ model, service })
    : words.modelsCardWithKey({ model, service });
};
