import type { ModelFailure } from "@lumkin/api/events.ts";
import type { ModelProvider } from "@lumkin/api/providers.ts";

import type { Words } from "./en.ts";

type Provider = typeof ModelProvider.Type;

export type Why = typeof ModelFailure.Type;

interface FailureWords {
  readonly said: string;
  readonly wait: string | null;
  readonly next: string | null;
  readonly reconnect: Provider | null;
  readonly detail: string | null;
}

export const servicesIn = (words: Words): Readonly<Record<Provider, string>> => ({
  claude_plan: words.servicesClaudePlan,
  chatgpt_plan: words.servicesChatgptPlan,
  anthropic_api: words.servicesAnthropicApi,
  openai_api: words.servicesOpenaiApi,
});

const onPlan: ReadonlySet<Provider> = new Set(["claude_plan", "chatgpt_plan"]);

const just = (said: string, next: string | null, wait: string | null = null): FailureWords => ({
  said,
  wait,
  next,
  reconnect: null,
  detail: null,
});

export const failureWords = (
  words: Words,
  why: Why | null,
  until: { readonly resets: (time: number) => string; readonly waits: (time: number) => string },
): FailureWords => {
  if (why === null) {
    return just(words.failuresUnknown, words.failuresTryAgain);
  }
  const { provider, reason, resetAt, message } = why;

  if (provider === undefined) {
    return { ...just(words.failuresModel, words.failuresTryAgain), detail: message };
  }
  const service = servicesIn(words)[provider];
  const plan = onPlan.has(provider);
  const waits = (said: string, next: string = words.failuresTryAgain) =>
    resetAt === undefined
      ? just(said, next)
      : just(said, words.failuresTryAgainThen, until.waits(resetAt));

  switch (reason) {
    case "QuotaExhaustedError":
      return just(
        plan ? words.failuresPlanUsedUp({ service }) : words.failuresAccountUsedUp({ service }),
        resetAt !== undefined
          ? words.failuresCarryOnThen
          : plan
            ? words.failuresCarryOnOnceReset
            : words.failuresCheckBilling({ service }),
        resetAt === undefined ? null : until.resets(resetAt),
      );
    case "AuthenticationError":
      return {
        ...just(
          plan ? words.failuresPlanSignedOut({ service }) : words.failuresKeyRefused({ service }),
          null,
        ),
        reconnect: provider,
      };
    case "RateLimitError":
      return waits(words.failuresTooManyRequests({ service }), words.failuresWaitAMinute);
    case "InternalProviderError":
      return waits(words.failuresServiceProblem({ service }));
    case "NetworkError":
      return waits(words.failuresUnreachable({ service }));
    case "TimeoutError":
      return waits(words.failuresTookTooLong({ service }));
    case "ContentPolicyError":
      return just(words.failuresContentFilter({ service }), words.failuresPutAnotherWay);
    default:
      return { ...waits(words.failuresNoAnswer({ service })), detail: message };
  }
};
