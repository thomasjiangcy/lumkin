import {
  Cause,
  Context,
  Duration,
  Effect,
  flow,
  identity,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { AiError, LanguageModel, type Prompt, Response } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";

import type { ReasoningEffort } from "@lumkin/api";
import type { ModelProvider } from "@lumkin/api/providers.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import type { Reasoning } from "#model/openai.ts";

export type Effort = typeof ReasoningEffort.Type;

export class Model extends Context.Service<
  Model,
  {
    readonly api: string;
    readonly provider: string;
    readonly model: string;
    readonly contextWindow: number | undefined;
    readonly connection: typeof ModelProvider.Type;
    readonly effort: string | undefined;
  }
>()("lumkin/Model") {}

export class CurrentThread extends Context.Service<CurrentThread, string>()(
  "lumkin/CurrentThread",
) {}

export const LentBy = Context.Reference<string | undefined>("lumkin/model/LentBy", {
  defaultValue: () => undefined,
});

export const PreparePrompt = Context.Reference<(prompt: Prompt.RawInput) => Prompt.RawInput>(
  "lumkin/model/PreparePrompt",
  { defaultValue: () => identity },
);

const contextWindows: Readonly<Record<string, number>> = {
  "anthropic/claude-opus-5-5": 1_000_000,
  "anthropic/claude-opus-5-6": 1_000_000,
  "anthropic/claude-sonnet-5-6": 1_000_000,
  "openai/gpt-5.4-nano": 272_000,
  "openai/gpt-5.4-mini": 272_000,
  "openai/gpt-6.2-sol": 500_000,
};

export const defaultModel = "gpt-6.2-sol";

export const defaultAnthropicModel = "claude-sonnet-5-6";

export const smallModel = "gpt-6-luna";

export const smallClaudeModel = "claude-haiku-5-5";

export const strongestModel = "gpt-6.3-astra";

export const strongestClaudeModel = "claude-opus-5-6";

const defaultEfforts: Readonly<Record<string, Effort>> = {
  [defaultModel]: "low",
  [smallModel]: "low",
  [defaultAnthropicModel]: "medium",
};

export const effortFor = (model: string, chosen: Effort | "" | undefined) =>
  chosen || defaultEfforts[model];

export const openAi = (options: {
  readonly connection?: typeof ModelProvider.Type;
  readonly model: string;
  readonly contextWindow?: number | undefined;
  readonly apiKey?: Redacted.Redacted | undefined;
  readonly apiUrl?: string;
  readonly transformClient?: (client: HttpClient.HttpClient) => HttpClient.HttpClient;
  readonly reasoning?: Reasoning;
}) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "openai-responses",
      provider: "openai",
      model: options.model,
      contextWindow: options.contextWindow ?? contextWindows[`openai/${options.model}`],
      connection: options.connection ?? "openai_api",
      effort: options.reasoning?.effort,
    }),
    Layer.unwrap(
      Effect.gen(function* () {
        const { layer } = yield* Effect.promise(() => import("#model/openai.ts"));

        return layer({ ...options, thread: yield* CurrentThread });
      }),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));

export const anthropic = (options: {
  readonly model: string;
  readonly contextWindow?: number | undefined;
  readonly apiKey: Redacted.Redacted;
  readonly apiUrl?: string;
  readonly effort?: Effort | undefined;
}) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "anthropic-messages",
      provider: "anthropic",
      model: options.model,
      contextWindow: options.contextWindow ?? contextWindows[`anthropic/${options.model}`],
      connection: "anthropic_api",
      effort: options.effort,
    }),
    Layer.unwrap(
      Effect.promise(() => import("#model/anthropic.ts")).pipe(
        Effect.map(({ layer }) => layer(options)),
      ),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));

export const inChatFormat = (options: {
  readonly provider: string;
  readonly connection: typeof ModelProvider.Type;
  readonly model: string;
  readonly contextWindow: number | undefined;
  readonly apiKey: Redacted.Redacted;
  readonly apiUrl: string;
  readonly effort?: Effort | undefined;
  readonly prepare?: (prompt: Prompt.Prompt) => Prompt.Prompt;
}) =>
  Layer.merge(
    Layer.succeed(Model, {
      api: "openai-completions",
      provider: options.provider,
      model: options.model,
      contextWindow: options.contextWindow,
      connection: options.connection,
      effort: options.effort,
    }),
    Layer.unwrap(
      Effect.promise(() => import("#model/chat-completions.ts")).pipe(
        Effect.map(({ inChat, layer }) =>
          Layer.merge(
            layer(options),
            Layer.succeed(PreparePrompt, flow(inChat, options.prepare ?? identity)),
          ),
        ),
      ),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));

export const chatGpt = (options: {
  readonly model: string;
  readonly contextWindow?: number | undefined;
  readonly apiUrl?: string;
  readonly effort?: Effort | undefined;
}) =>
  Effect.map(ChatGpt, ({ token }) =>
    openAi({
      ...options,
      connection: "chatgpt_plan",
      apiUrl: options.apiUrl ?? "https://api.openai.com/v1",
      reasoning: {
        summary: "auto",
        ...(options.effort === undefined ? {} : { effort: options.effort }),
      },
      transformClient: HttpClient.mapRequestEffect((request) =>
        token.pipe(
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

const Reported = Schema.Struct({
  code: Schema.optional(Schema.NullOr(Schema.String)),
  type: Schema.optional(Schema.String),
  message: Schema.String,
});

const badRequest = /^(invalid_|context_length|not_found|permission|request_too_large)/;

const reported = (error: unknown) => {
  const { code, type, message } = Option.getOrElse(
    Schema.decodeUnknownOption(Reported)(error),
    () => ({
      code: undefined,
      type: undefined,
      message: "The provider reported an error.",
    }),
  );
  const kind = code ?? type ?? "";

  return AiError.make({
    module: "LanguageModel",
    method: "streamText",
    reason: badRequest.test(kind)
      ? new AiError.InvalidRequestError({
          description: message,
          metadata: { openai: { errorCode: kind } },
        })
      : kind === "insufficient_quota"
        ? new AiError.QuotaExhaustedError({})
        : new AiError.InternalProviderError({ description: message }),
  });
};

export const whole = <E, R>(stream: Stream.Stream<Response.StreamPart<any, any>, E, R>) =>
  stream.pipe(
    Stream.mapEffect((part) =>
      part.type === "error" ? Effect.fail(reported(part.error)) : Effect.succeed(part),
    ),
    Stream.runCollect,
    Effect.map((parts) => new LanguageModel.GenerateTextResponse<any, any>(assemble(parts))),
  );

export const toUsage = ({ inputTokens, outputTokens }: Response.Usage) => ({
  input: inputTokens.uncached ?? 0,
  output: outputTokens.total ?? 0,
  cacheRead: inputTokens.cacheRead ?? 0,
  cacheWrite: inputTokens.cacheWrite ?? 0,
  ...(outputTokens.reasoning === undefined ? {} : { reasoning: outputTokens.reasoning }),
});

export type Failure =
  | { readonly kind: "retry"; readonly after?: Duration.Duration }
  | { readonly kind: "fail" }
  | { readonly kind: "overflow" }
  | { readonly kind: "refused" };

const fail: Failure = { kind: "fail" };

type ResponseHeaders = { readonly [name: string]: string | Redacted.Redacted<string> };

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
    (errorCode(reason) === "context_length_exceeded" ||
      /prompt is too long|input token count .*exceeds the maximum/i.test(reason.description ?? ""))
  ) {
    return { kind: "overflow" };
  }
  if (
    reason._tag === "ContentPolicyError" ||
    (reason._tag === "InvalidRequestError" && errorCode(reason) === "invalid_prompt")
  ) {
    return { kind: "refused" };
  }

  if (header(headers, "x-should-retry") === "true") {
    return retry;
  }
  if (header(headers, "x-should-retry") === "false") {
    return fail;
  }

  if (status === 408 || status === 409) {
    return retry;
  }

  switch (reason._tag) {
    case "RateLimitError":
    case "InternalProviderError":
      return retry;
    case "NetworkError":
      return reason.reason === "TransportError" ? retry : fail;
    case "UnknownError":
      return status !== undefined && status >= 400 && status < 500 ? fail : retry;
    case "QuotaExhaustedError":
    case "AuthenticationError":
    case "InvalidRequestError":
    case "InvalidResponseError":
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
