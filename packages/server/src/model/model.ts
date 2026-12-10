import { AnthropicClient, AnthropicLanguageModel } from "@effect/ai-anthropic";
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai";
import {
  Cause,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { type AiError, LanguageModel, Response } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";

import type { ReasoningEffort } from "@lumkin/api";
import { ChatGpt } from "#connections/chatgpt.ts";

export type Effort = typeof ReasoningEffort.Type;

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
 * The input limit of the models Lumkin is used with, from models.dev and the providers' lists of
 * models. A connection can give it for any other.
 */
const contextWindows: Readonly<Record<string, number>> = {
  "anthropic/claude-opus-5-5": 1_000_000,
  "openai/gpt-5.4-nano": 272_000,
  "openai/gpt-5.4-mini": 272_000,
  "openai/gpt-6.2-sol": 500_000,
};

/** The model OpenAI lists first, used unless a connection names another. */
export const defaultModel = "gpt-6.2-sol";

/** Anthropic's current Opus, used unless a connection names another. */
export const defaultAnthropicModel = "claude-opus-5-5";

export const openAi = (options: {
  readonly model: string;
  /** Left out, it's taken from what's known about the model. */
  readonly contextWindow?: number | undefined;
  /** Left out, requests carry no key, for a gateway that adds its own. */
  readonly apiKey?: Redacted.Redacted | undefined;
  readonly apiUrl?: string;
  /** Changes each request, such as to sign it. */
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
  /** Left out, the model reasons as OpenAI sees fit and says nothing of it. */
  readonly reasoning?: (typeof OpenAiLanguageModel.Config.Service)["reasoning"];
}) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "openai-responses",
      provider: "openai",
      model: options.model,
      contextWindow: options.contextWindow ?? contextWindows[`openai/${options.model}`],
    }),
    // OpenAI keeps responses on its side unless told not to.
    OpenAiLanguageModel.layer({
      model: options.model,
      config: { store: false, reasoning: options.reasoning },
    }),
  ).pipe(
    Layer.provide(
      OpenAiClient.layer({
        apiKey: options.apiKey,
        apiUrl: options.apiUrl,
        transformClient: options.transformClient,
      }),
    ),
    Layer.provide(FetchHttpClient.layer),
  );

/** Anthropic's API, with a key. */
export const anthropic = (options: {
  readonly model: string;
  /** Left out, it's taken from what's known about the model. */
  readonly contextWindow?: number | undefined;
  readonly apiKey: Redacted.Redacted;
  readonly apiUrl?: string;
  /** Left out, as the model sees fit. */
  readonly effort?: Effort | undefined;
}) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "anthropic-messages",
      provider: "anthropic",
      model: options.model,
      contextWindow: options.contextWindow ?? contextWindows[`anthropic/${options.model}`],
    }),
    // Anthropic caches a prompt's start only where it's asked to. Marking the last block each time
    // lets the next step read all of this one's prompt from the cache.
    AnthropicLanguageModel.layer({
      model: options.model,
      config: {
        cache_control: { type: "ephemeral" },
        ...(options.effort === undefined ? {} : { output_config: { effort: options.effort } }),
      },
    }),
  ).pipe(
    Layer.provide(AnthropicClient.layer({ apiKey: options.apiKey, apiUrl: options.apiUrl })),
    Layer.provide(FetchHttpClient.layer),
  );

/**
 * OpenAI's API on the owner's ChatGPT plan, with the token from signing in. Before then, requests
 * carry none, so OpenAI turns them down.
 */
export const chatGpt = (options: {
  readonly model: string;
  readonly contextWindow?: number | undefined;
  /** Left out, OpenAI itself. */
  readonly apiUrl?: string;
  /** Left out, as the model sees fit. */
  readonly effort?: Effort | undefined;
}) =>
  Effect.map(ChatGpt, ({ token }) =>
    openAi({
      ...options,
      apiUrl: options.apiUrl ?? "https://api.openai.com/v1",
      // Not on an API key, where OpenAI turns down every request if the organization isn't verified.
      reasoning: {
        summary: "auto",
        ...(options.effort === undefined ? {} : { effort: options.effort }),
      },
      transformClient: HttpClient.mapRequestEffect((request) =>
        token.pipe(
          // Lumkin's own fault, not the request's.
          Effect.catchTag("SecretError", Effect.die),
          Effect.map(
            Option.match({
              onNone: () => request,
              onSome: (value) => HttpClientRequest.bearerToken(request, value),
            }),
          ),
        ),
      ),
    }),
  ).pipe(Layer.unwrap);

type Metadata = Response.ProviderMetadata;

const isRecord = (value: Schema.Json | null): value is { readonly [key: string]: Schema.Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// A provider can put some of a part's metadata on its start and the rest on its end.
const mergeMetadata = (start: Metadata, end: Metadata): Metadata =>
  Object.fromEntries(
    [...new Set([...Object.keys(start), ...Object.keys(end)])].map((provider) => {
      const first = start[provider] ?? null;
      const last = end[provider] ?? null;

      return [
        provider,
        isRecord(first) && isRecord(last)
          ? Object.fromEntries([...Object.entries(first), ...Object.entries(last)])
          : (last ?? first),
      ];
    }),
  );

type Piece =
  | { readonly kind: "whole"; readonly part: Response.Part<any, any> }
  | {
      readonly kind: "open";
      readonly type: "text" | "reasoning";
      text: string;
      metadata: Metadata;
    };

/** Puts a streamed reply back together, in the parts a whole reply has. */
export const assemble = (
  parts: Iterable<Response.StreamPart<any, any>>,
): Array<Response.Part<any, any>> => {
  const pieces: Array<Piece> = [];
  const open = new Map<string, Extract<Piece, { kind: "open" }>>();

  for (const part of parts) {
    switch (part.type) {
      case "text-start":
      case "reasoning-start": {
        const type = part.type === "text-start" ? "text" : "reasoning";
        const started: Extract<Piece, { kind: "open" }> = {
          kind: "open",
          type,
          text: "",
          metadata: part.metadata,
        };
        open.set(`${type}:${part.id}`, started);
        pieces.push(started);
        break;
      }
      case "text-delta":
      case "reasoning-delta": {
        const started = open.get(`${part.type === "text-delta" ? "text" : "reasoning"}:${part.id}`);
        if (started !== undefined) {
          started.text += part.delta;
        }
        break;
      }
      case "text-end":
      case "reasoning-end": {
        const key = `${part.type === "text-end" ? "text" : "reasoning"}:${part.id}`;
        const started = open.get(key);
        if (started !== undefined) {
          started.metadata = mergeMetadata(started.metadata, part.metadata);
        }
        open.delete(key);
        break;
      }
      // Tool arguments arrive whole too, as a tool call. A failure ends with a finish part.
      case "tool-params-start":
      case "tool-params-delta":
      case "tool-params-end":
      case "error":
        break;
      default:
        pieces.push({ kind: "whole", part });
    }
  }

  return pieces.map((piece) =>
    piece.kind === "whole"
      ? piece.part
      : Response.makePart(piece.type, { text: piece.text, metadata: piece.metadata }),
  );
};

/**
 * Waits for all of a streamed reply. ChatGPT plans take only streamed requests, and it's the same
 * reply either way.
 */
export const whole = <E, R>(stream: Stream.Stream<Response.StreamPart<any, any>, E, R>) =>
  stream.pipe(
    Stream.runCollect,
    Effect.map((parts) => new LanguageModel.GenerateTextResponse<any, any>(assemble(parts))),
  );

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

  if (
    reason._tag === "InvalidRequestError" &&
    // OpenAI says so with a code, Anthropic only in its message.
    (errorCode(reason) === "context_length_exceeded" ||
      /prompt is too long/i.test(reason.description ?? ""))
  ) {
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
