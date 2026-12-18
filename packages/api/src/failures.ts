export interface Why {
  readonly api: string;
  readonly provider: string;
  readonly reason: string | null;
  readonly message: string;
  readonly resetAt: number | null;
}

export interface FailureWords {
  readonly said: string;
  readonly next: string | null;
  readonly reconnect: "claude" | "providers" | null;
  readonly detail: string | null;
}

export interface FailureTimes {
  readonly resets: (time: number) => string;
  readonly waits: (time: number) => string;
}

const names: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  chatgpt: "ChatGPT",
};

export const modelName = ({ api, provider }: Pick<Why, "api" | "provider">) =>
  api === "claude-code" ? "Claude" : (names[provider] ?? provider);

const tryAgain = "Send a message to try again.";

export const failureWords = (why: Why | null, times: FailureTimes): FailureWords => {
  const words = (said: string, next: string | null, detail: string | null = null) => ({
    said,
    next,
    reconnect: null,
    detail,
  });

  if (why === null) {
    return words("Lumkin couldn't finish this.", tryAgain);
  }
  const name = modelName(why);
  const claudePlan = why.api === "claude-code";
  const plan = claudePlan || why.provider === "chatgpt";
  const after = (otherwise: string) =>
    why.resetAt === null
      ? otherwise
      : `It resets ${times.resets(why.resetAt)}. Send a message then to carry on.`;

  switch (why.reason) {
    case "QuotaExhaustedError":
      return plan
        ? words(
            `You've reached your ${name} plan's usage limit.`,
            after("Send a message once it resets to carry on."),
          )
        : words(
            `Your ${name} account is out of credit or over its limit.`,
            after(`Check your plan or billing with ${name}, then ${tryAgain.toLowerCase()}`),
          );
    case "AuthenticationError":
      return {
        said: claudePlan
          ? "Claude Code isn't signed in to your Claude plan any more."
          : `${name} didn't accept Lumkin's connection.`,
        next: null,
        reconnect: claudePlan ? "claude" : "providers",
        detail: null,
      };
    case "RateLimitError":
      return words(
        `${name} has had too many requests.`,
        why.resetAt === null
          ? `Wait a minute, then ${tryAgain.toLowerCase()}`
          : `It asked to wait ${times.waits(why.resetAt)}. Send a message then to try again.`,
      );
    case "InternalProviderError":
      return words(`${name} had a problem on its side.`, tryAgain);
    case "NetworkError":
      return words(`Lumkin couldn't reach ${name}.`, tryAgain);
    case "TimeoutError":
      return words(`${name} took too long to reply.`, tryAgain);
    case "ContentPolicyError":
      return words(`${name}'s content filter stopped the reply.`, "Try putting it another way.");
    default:
      return words(`${name} couldn't answer this.`, tryAgain, why.message);
  }
};
