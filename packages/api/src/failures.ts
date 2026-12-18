import type { ModelFailure } from "./events.ts";

export type Why = typeof ModelFailure.Type;

export interface FailureWords {
  readonly said: string;
  readonly next: string | null;
  readonly reconnect: { readonly connection: string; readonly label: string } | null;
  readonly detail: string | null;
}

export interface FailureTimes {
  readonly resets: (time: number) => string;
  readonly waits: (time: number) => string;
}

const tryAgain = "Send a message to try again.";

const timed = (why: Why, times: FailureTimes) =>
  why.resetAt === undefined
    ? undefined
    : why.reason === "QuotaExhaustedError"
      ? `It resets ${times.resets(why.resetAt)}. Send a message then to carry on.`
      : `It asked to wait ${times.waits(why.resetAt)}. Send a message then to try again.`;

export const failureWords = (why: Why | null, times: FailureTimes): FailureWords =>
  why === null
    ? { said: "Lumkin couldn't finish this.", next: tryAgain, reconnect: null, detail: null }
    : {
        said: why.said ?? "The model couldn't answer this.",
        next: why.reconnect === undefined ? (timed(why, times) ?? why.next ?? tryAgain) : null,
        reconnect: why.reconnect ?? null,
        detail: why.said === undefined || why.detail === true ? why.message : null,
      };
