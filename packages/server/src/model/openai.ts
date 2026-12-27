import { OpenAiClient, OpenAiLanguageModel, OpenAiSchema } from "@effect/ai-openai";
import { Effect, flow, identity, Layer, type Redacted, Stream } from "effect";
import { AiError } from "effect/ai";
import { HttpClient, HttpClientRequest } from "effect/http";

export type Reasoning = (typeof OpenAiLanguageModel.Config.Service)["reasoning"];

type Streamed = typeof OpenAiSchema.ResponseStreamEvent.Type;

const is =
  <const Type extends string>(type: Type) =>
  (event: Streamed): event is Extract<Streamed, { readonly type: Type }> =>
    event.type === type;

const AlwaysStreamed = Layer.effect(
  OpenAiClient.OpenAiClient,
  Effect.map(OpenAiClient.OpenAiClient, (client) => ({
    ...client,
    createResponse: Effect.fnUntraced(function* (
      request: Parameters<typeof client.createResponse>[0],
    ) {
      const [http, stream] = yield* client.createResponseStream(request);
      const events = yield* Stream.runCollect(stream);
      const last =
        events.findLast(is("response.completed")) ?? events.findLast(is("response.incomplete"));

      if (last === undefined) {
        return yield* AiError.make({
          module: "OpenAiClient",
          method: "createResponse",
          reason: new AiError.InternalProviderError({
            description: "The provider reported an error.",
          }),
        });
      }
      const output = events.filter(is("response.output_item.done")).map(({ item }) => item);

      return [{ ...last.response, output }, http] as const;
    }),
  })),
);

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
    Layer.provide(AlwaysStreamed),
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
