import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai";
import { flow, identity, Layer, type Redacted } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

export type Reasoning = (typeof OpenAiLanguageModel.Config.Service)["reasoning"];

export const layer = (options: {
  readonly model: string;
  readonly thread: string;
  readonly apiKey?: Redacted.Redacted | undefined;
  readonly apiUrl?: string | undefined;
  readonly transformClient?: ((client: HttpClient.HttpClient) => HttpClient.HttpClient) | undefined;
  readonly reasoning?: Reasoning | undefined;
}) =>
  OpenAiLanguageModel.layer({
    model: options.model,
    config: { store: false, reasoning: options.reasoning },
  }).pipe(
    Layer.provide(
      OpenAiClient.layer({
        apiKey: options.apiKey,
        apiUrl: options.apiUrl,
        transformClient: flow(
          options.transformClient ?? identity,
          HttpClient.mapRequest(HttpClientRequest.setHeader("session-id", options.thread)),
        ),
      }),
    ),
  );
