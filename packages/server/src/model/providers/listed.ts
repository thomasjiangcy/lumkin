import { Effect, type Schema } from "effect";
import { HttpClient, type HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

export const listed = <A, I>(
  schema: Schema.Codec<A, I>,
  request: HttpClientRequest.HttpClientRequest,
) =>
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);

    return yield* Effect.flatMap(
      client.execute(request),
      HttpIncomingMessage.schemaBodyJson(schema),
    );
  }).pipe(Effect.provide(FetchHttpClient.layer));
