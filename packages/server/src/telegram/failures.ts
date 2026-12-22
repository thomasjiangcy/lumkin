import type { ModelFailure } from "@lumkin/api/events.ts";
import type { Provider } from "#model/providers.ts";

const onPlan: ReadonlySet<Provider> = new Set(["claude_plan", "chatgpt_plan"]);

export type Why = typeof ModelFailure.Type;

interface FailureWords {
  readonly said: string;
  readonly wait: string | null;
  readonly next: string | null;
  readonly reconnect: Provider | null;
  readonly detail: string | null;
}

const services: Readonly<Record<Provider, string>> = {
  claude_plan: "Claude",
  chatgpt_plan: "ChatGPT",
  anthropic_api: "Anthropic",
  openai_api: "OpenAI",
};

const tryAgain = "Send a message to try again.";

const just = (said: string, next: string | null, wait: string | null = null): FailureWords => ({
  said,
  wait,
  next,
  reconnect: null,
  detail: null,
});

const about = (milliseconds: number) => {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);

  return minutes < 90
    ? `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`
    : hours < 36
      ? `about ${hours} hours`
      : `about ${days} days`;
};

export const failureWords = (why: Why | null, now: number): FailureWords => {
  if (why === null) {
    return just("Lumkin couldn't finish this.", tryAgain);
  }
  const { provider, reason, resetAt, message } = why;

  if (provider === undefined) {
    return { ...just("The model couldn't answer this.", tryAgain), detail: message };
  }
  const name = services[provider];
  const plan = onPlan.has(provider);
  const waits = (said: string, next = tryAgain) =>
    resetAt === undefined
      ? just(said, next)
      : just(
          said,
          "Send a message then to try again.",
          `It asked to wait ${about(resetAt - now)}.`,
        );

  switch (reason) {
    case "QuotaExhaustedError":
      return just(
        plan
          ? `You've reached your ${name} plan's usage limit.`
          : `Your ${name} account is out of credit or over its limit.`,
        resetAt !== undefined
          ? "Send a message then to carry on."
          : plan
            ? "Send a message once it resets to carry on."
            : `Check your plan or billing with ${name}, then send a message to try again.`,
        resetAt === undefined ? null : `It resets in ${about(resetAt - now)}.`,
      );
    case "AuthenticationError":
      return {
        ...just(
          provider === "claude_plan"
            ? "Claude Code isn't signed in to your Claude plan any more."
            : plan
              ? `Lumkin isn't signed in to your ${name} plan any more.`
              : `${name} didn't accept Lumkin's connection.`,
          null,
        ),
        reconnect: provider,
      };
    case "RateLimitError":
      return waits(
        `${name} has had too many requests.`,
        "Wait a minute, then send a message to try again.",
      );
    case "InternalProviderError":
      return waits(`${name} had a problem on its side.`);
    case "NetworkError":
      return waits(`Lumkin couldn't reach ${name}.`);
    case "TimeoutError":
      return waits(`${name} took too long to reply.`);
    case "ContentPolicyError":
      return just(`${name}'s content filter stopped the reply.`, "Try putting it another way.");
    default:
      return { ...waits(`${name} couldn't answer this.`), detail: message };
  }
};
