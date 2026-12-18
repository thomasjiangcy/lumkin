export interface Explanation {
  readonly said: string;
  readonly next: string | null;
  readonly reconnect?: string;
  readonly detail?: boolean;
}

const kinds = [
  "QuotaExhaustedError",
  "AuthenticationError",
  "RateLimitError",
  "InternalProviderError",
  "NetworkError",
  "TimeoutError",
  "ContentPolicyError",
] as const;

export type Kind = (typeof kinds)[number];

export type Explanations = Partial<Record<Kind, Explanation>>;

const tryAgain = "Send a message to try again.";

const defaults = (name: string): Record<Kind, Explanation> => ({
  QuotaExhaustedError: {
    said: `Your ${name} account is out of credit or over its limit.`,
    next: `Check your plan or billing with ${name}, then send a message to try again.`,
  },
  AuthenticationError: {
    said: `${name} didn't accept Lumkin's connection.`,
    next: null,
    reconnect: "Connect it again",
  },
  RateLimitError: {
    said: `${name} has had too many requests.`,
    next: "Wait a minute, then send a message to try again.",
  },
  InternalProviderError: { said: `${name} had a problem on its side.`, next: tryAgain },
  NetworkError: { said: `Lumkin couldn't reach ${name}.`, next: tryAgain },
  TimeoutError: { said: `${name} took too long to reply.`, next: tryAgain },
  ContentPolicyError: {
    said: `${name}'s content filter stopped the reply.`,
    next: "Try putting it another way.",
  },
});

export const plan = (name: string): Explanations => ({
  QuotaExhaustedError: {
    said: `You've reached your ${name} plan's usage limit.`,
    next: "Send a message once it resets to carry on.",
  },
  AuthenticationError: {
    said: `Lumkin isn't signed in to your ${name} plan any more.`,
    next: null,
    reconnect: "Sign in again",
  },
});

const isKind = (reason: string | undefined): reason is Kind =>
  kinds.some((kind) => kind === reason);

export const explain = (
  {
    name,
    connection,
    failures,
  }: { readonly name: string; readonly connection: string; readonly failures: Explanations },
  reason: string | undefined,
) => {
  const { said, next, reconnect, detail }: Explanation = isKind(reason)
    ? (failures[reason] ?? defaults(name)[reason])
    : { said: `${name} couldn't answer this.`, next: tryAgain, detail: true };

  return {
    said,
    next,
    ...(detail === true ? { detail } : {}),
    ...(reconnect === undefined ? {} : { reconnect: { connection, label: reconnect } }),
  };
};
