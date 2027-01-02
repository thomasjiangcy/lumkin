import { Effect, Option, Schema } from "effect";
import { HttpClient, type HttpClientRequest, HttpIncomingMessage } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { NotGenerated } from "./source.ts";

const Refused = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) });
const Refusal = Schema.Union([Refused, Schema.NonEmptyArray(Refused)]);

const noAnswer = (service: string) => new NotGenerated({ why: `${service} didn't answer.` });

export const generatedBy = <A, I>(
  service: string,
  schema: Schema.Codec<A, I>,
  request: HttpClientRequest.HttpClientRequest,
) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const response = yield* Effect.mapError(client.execute(request), () => noAnswer(service));

    if (response.status >= 400) {
      const refusal = yield* Effect.option(HttpIncomingMessage.schemaBodyJson(Refusal)(response));
      const said = Option.match(refusal, {
        onNone: () => `status ${response.status}`,
        onSome: (body) => ("error" in body ? body : body[0]).error.message,
      });

      return yield* new NotGenerated({ why: `${service} refused: ${said}` });
    }

    return yield* Effect.mapError(HttpIncomingMessage.schemaBodyJson(schema)(response), () =>
      noAnswer(service),
    );
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer));
