import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai";
import {
  Cause,
  Config,
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import type { AiError, Response } from "effect/ai";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";

/** Which model answers. Recorded with every reply. */
export class Model extends Context.Service<
  Model,
  {
    readonly api: string;
    readonly provider: string;
    readonly model: string;
    /** How many tokens a prompt can have, if known. Unknown, it's never compacted ahead of time. */
    readonly contextWindow: number | undefined;
  }
>()("lumkin/Model") {}

/**
 * The input limit of the models Lumkin is used with, from models.dev. `LUMKIN_CONTEXT_WINDOW` sets
 * it for any other.
 */
const contextWindows: Readonly<Record<string, number>> = {
  "openai/gpt-5.4-nano": 272_000,
  "openai/gpt-5.4-mini": 272_000,
};

export class UnknownProvider extends Data.TaggedError("UnknownProvider")<{
  readonly model: string;
}> {}

export const openAi = (options: {
  readonly model: string;
  /** Left out, it's taken from what's known about the model. */
  readonly contextWindow?: number | undefined;
  /** Left out, requests carry no key, for a gateway that adds its own. */
  readonly apiKey?: Redacted.Redacted | undefined;
  readonly apiUrl?: string;
}) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "openai-responses",
      provider: "openai",
      model: options.model,
      contextWindow: options.contextWindow ?? contextWindows[`openai/${options.model}`],
    }),
    // OpenAI keeps responses on its side unless told not to.
    OpenAiLanguageModel.layer({ model: options.model, config: { store: false } }),
  ).pipe(
    Layer.provide(OpenAiClient.layer({ apiKey: options.apiKey, apiUrl: options.apiUrl })),
    Layer.provide(FetchHttpClient.layer),
  );

/**
 * `LUMKIN_MODEL` names the provider and model, such as `openai/gpt-5.4-nano`. `OPENAI_BASE_URL`
 * sends requests somewhere other than OpenAI, such as a gateway. `OPENAI_API_KEY` is needed only
 * without one, since a gateway may add the key itself. `LUMKIN_CONTEXT_WINDOW` is how many tokens
 * a prompt can have, for a model Lumkin doesn't know.
 */
export const ModelFromConfig = Effect.gen(function* () {
  const name = yield* Config.NonEmptyString("LUMKIN_MODEL");
  const contextWindow = Option.getOrUndefined(
    yield* Config.option(
      Config.schema(Schema.Int.check(Schema.isGreaterThan(0)), "LUMKIN_CONTEXT_WINDOW"),
    ),
  );
  const [provider, model] = name.split(/\/(.*)/);

  if (provider !== "openai" || model === undefined || model === "") {
    return yield* new UnknownProvider({ model: name });
  }

  const baseUrl = yield* Config.option(Config.URL("OPENAI_BASE_URL"));

  if (Option.isNone(baseUrl)) {
    return openAi({ model, contextWindow, apiKey: yield* Config.Redacted("OPENAI_API_KEY") });
  }

  const apiKey = yield* Config.option(Config.Redacted("OPENAI_API_KEY"));

  return openAi({
    model,
    contextWindow,
    apiKey: Option.getOrUndefined(apiKey),
    // Paths are added after it, so a trailing slash would double up.
    apiUrl: baseUrl.value.href.replace(/\/$/, ""),
  });
}).pipe(Layer.unwrap);

/** How many tokens a call used, as the log records it. */
export const toUsage = ({ inputTokens, outputTokens }: Response.Usage) => ({
  input: inputTokens.uncached ?? 0,
  output: outputTokens.total ?? 0,
  cacheRead: inputTokens.cacheRead ?? 0,
  cacheWrite: inputTokens.cacheWrite ?? 0,
  ...(outputTokens.reasoning === undefined ? {} : { reasoning: outputTokens.reasoning }),
});

/** What to do about a failed model call. */
export type Failure =
  | { readonly kind: "retry"; readonly after?: Duration.Duration }
  | { readonly kind: "fail" }
  // The prompt is longer than the model takes.
  | { readonly kind: "overflow" };

const fail: Failure = { kind: "fail" };

type ResponseHeaders = { readonly [name: string]: string | Redacted.Redacted<string> };

// Sensitive headers arrive redacted, and none of those matter here.
const header = (headers: ResponseHeaders, name: string) => {
  const value = headers[name];

  return typeof value === "string" ? value : undefined;
};

const retryAfter = (headers: ResponseHeaders, now: number): Duration.Duration | undefined => {
  const millis = header(headers, "retry-after-ms");

  if (millis !== undefined && Number.isFinite(Number(millis)) && Number(millis) >= 0) {
    return Duration.millis(Number(millis));
  }

  const raw = header(headers, "retry-after");
  const parsed = raw === undefined ? undefined : Headers.parseRetryAfter(raw);

  return parsed !== undefined && Result.isSuccess(parsed)
    ? Headers.retryAfterDelay(parsed.success, now)
    : undefined;
};

const errorCode = (reason: AiError.InvalidRequestError) => {
  const openAi = reason.metadata?.["openai"];

  return typeof openAi === "object" && openAi !== null && !Array.isArray(openAi)
    ? openAi["errorCode"]
    : undefined;
};

/**
 * Anything not known to be lasting is retried, because passing failures come in shapes nobody
 * expects. The order follows what pi and opencode learned from many providers.
 */
export const classifyError = (
  error: AiError.AiError | Cause.TimeoutError,
  now: number,
): Failure => {
  if (Cause.isTimeoutError(error)) {
    return { kind: "retry" };
  }

  const { reason } = error;
  const response = "http" in reason ? reason.http?.response : undefined;
  const status = response?.status;
  const headers = response?.headers ?? {};
  const after = retryAfter(headers, now);
  const retry: Failure = after === undefined ? { kind: "retry" } : { kind: "retry", after };

  if (reason._tag === "InvalidRequestError" && errorCode(reason) === "context_length_exceeded") {
    return { kind: "overflow" };
  }

  // OpenAI's and Anthropic's own SDKs obey this before anything else.
  if (header(headers, "x-should-retry") === "true") {
    return retry;
  }
  if (header(headers, "x-should-retry") === "false") {
    return fail;
  }

  // Effect files these under errors that are not retried.
  if (status === 408 || status === 409) {
    return retry;
  }

  switch (reason._tag) {
    case "RateLimitError":
    case "InternalProviderError":
      return retry;
    case "NetworkError":
      // The others mean the request could not be built, which retrying won't fix.
      return reason.reason === "TransportError" ? retry : fail;
    case "UnknownError":
      return status !== undefined && status >= 400 && status < 500 ? fail : retry;
    case "QuotaExhaustedError":
    case "AuthenticationError":
    case "ContentPolicyError":
    case "InvalidRequestError":
    // Usually a change in the provider's API, which does not pass.
    case "InvalidResponseError":
    // Nothing offers tools or asks for structured output yet.
    case "InvalidOutputError":
    case "StructuredOutputError":
    case "UnsupportedSchemaError":
    case "ToolNotFoundError":
    case "ToolParameterValidationError":
    case "InvalidToolResultError":
    case "ToolResultEncodingError":
    case "ToolConfigurationError":
    case "ToolkitRequiredError":
    case "InvalidUserInputError":
      return fail;
  }
};
