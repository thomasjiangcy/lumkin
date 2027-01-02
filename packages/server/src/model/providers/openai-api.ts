import { Effect, Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { OpenAiApi, openAiUrl, providerName } from "#connections/openai-api.ts";
import { effortFor, openAi } from "#model/model.ts";
import { listed } from "./listed.ts";
import { type ModelSource, NotListed } from "./source.ts";

const Models = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({ id: Schema.String, created: Schema.optionalKey(Schema.Number) }),
  ),
});

export const canChat = (id: string) =>
  /^gpt-\d/.test(id) &&
  !/image|audio|realtime|transcribe|tts|search|chat|instruct|-\d{4}-\d{2}-\d{2}$/.test(id);

export const openAiListed = Effect.gen(function* () {
  const { url, key } = Option.getOrThrow(yield* (yield* OpenAiApi).connection);
  const request = HttpClientRequest.get(`${url}/models`);
  const { data } = yield* listed(
    Models,
    key === undefined ? request : HttpClientRequest.bearerToken(request, key),
  );

  return data.toSorted((a, b) => (b.created ?? 0) - (a.created ?? 0));
}).pipe(Effect.mapError((cause) => new NotListed({ cause })));

export const openAiApi: ModelSource<OpenAiApi> = {
  name: providerName,
  isConnected: Effect.flatMap(OpenAiApi, ({ connection }) => Effect.map(connection, Option.isSome)),
  forget: Effect.flatMap(OpenAiApi, ({ forget }) => forget),
  list: Effect.gen(function* () {
    const { url } = Option.getOrThrow(yield* (yield* OpenAiApi).connection);
    const newestFirst = yield* openAiListed;

    return url === openAiUrl
      ? newestFirst.filter(({ id }) => canChat(id)).map(({ id }) => ({ name: id }))
      : newestFirst.map(({ id }) => ({ name: id, label: id }));
  }).pipe(Effect.mapError((cause) => new NotListed({ cause }))),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const connection = Option.getOrThrow(yield* (yield* OpenAiApi).connection);
      const model = name || connection.model;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: openAi({
          model,
          contextWindow: model === connection.model ? connection.contextWindow : undefined,
          apiKey: connection.key,
          apiUrl: connection.url,
          reasoning: effort === undefined ? undefined : { effort },
        }),
      };
    }),
};
