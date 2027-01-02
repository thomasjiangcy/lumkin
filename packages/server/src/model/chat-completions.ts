import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai-compat";
import { Effect, flow, Layer, type Redacted, Stream } from "effect";
import { AiError, Prompt } from "effect/ai";

const own = "openai-compat";

const filesAfterResults = (message: Prompt.ToolMessage) => {
  const files = message.content.flatMap((part) =>
    part.type === "tool-result"
      ? (part.modelOutput ?? []).flatMap((output) =>
          output.type === "file" ? [Prompt.makePart("file", output)] : [],
        )
      : [],
  );

  return files.length === 0 ? [message] : [message, Prompt.makeMessage("user", { content: files })];
};

const withoutOthersThinking = (message: Prompt.AssistantMessage) =>
  Prompt.makeMessage("assistant", {
    content: message.content.filter(
      (part) => part.type !== "reasoning" || part.options[own] !== undefined,
    ),
  });

export const inChat = (prompt: Prompt.RawInput) =>
  Prompt.fromMessages(
    Prompt.make(prompt).content.flatMap((message): ReadonlyArray<Prompt.Message> => {
      switch (message.role) {
        case "tool":
          return filesAfterResults(message);
        case "assistant":
          return [withoutOthersThinking(message)];
        default:
          return [message];
      }
    }),
  );

const badKey = /valid api key|api key (not valid|expired)/i;

const refusingBadKeys = (error: AiError.AiError) =>
  error.reason._tag === "InvalidRequestError" && badKey.test(error.reason.description ?? "")
    ? AiError.make({
        module: error.module,
        method: error.method,
        reason: new AiError.AuthenticationError({ kind: "InvalidKey", http: error.reason.http }),
      })
    : error;

export const layer = (options: {
  readonly model: string;
  readonly apiKey: Redacted.Redacted;
  readonly apiUrl: string;
  readonly effort?: string | undefined;
}) =>
  OpenAiLanguageModel.layer({
    model: options.model,
    config: {
      strictJsonSchema: false,
      ...(options.effort === undefined ? {} : { reasoning_effort: options.effort }),
    },
  }).pipe(
    Layer.provide(
      Layer.effect(
        OpenAiClient.OpenAiClient,
        Effect.map(
          OpenAiClient.make({ apiKey: options.apiKey, apiUrl: options.apiUrl }),
          (client) => ({
            ...client,
            createResponse: flow(client.createResponse, Effect.mapError(refusingBadKeys)),
            createResponseStream: flow(
              client.createResponseStream,
              Effect.mapError(refusingBadKeys),
              Effect.map(
                ([http, stream]) => [http, Stream.mapError(stream, refusingBadKeys)] as const,
              ),
            ),
          }),
        ),
      ),
    ),
  );
