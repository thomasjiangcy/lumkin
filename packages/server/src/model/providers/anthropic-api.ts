import { Effect, Option, Redacted, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import { ReasoningEffort } from "@lumkin/api";
import { AnthropicApi, providerName } from "#connections/anthropic-api.ts";
import { anthropic, effortFor, strongestClaudeModel } from "#model/model.ts";
import { listed } from "./listed.ts";
import { type ModelSource, NotListed } from "./source.ts";

const Supported = Schema.Struct({ supported: Schema.Boolean });
const Models = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      display_name: Schema.String,
      capabilities: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            effort: Schema.optionalKey(
              Schema.Struct({
                supported: Schema.Boolean,
                low: Schema.optionalKey(Schema.NullOr(Supported)),
                medium: Schema.optionalKey(Schema.NullOr(Supported)),
                high: Schema.optionalKey(Schema.NullOr(Supported)),
                xhigh: Schema.optionalKey(Schema.NullOr(Supported)),
                max: Schema.optionalKey(Schema.NullOr(Supported)),
              }),
            ),
          }),
        ),
      ),
    }),
  ),
});

export const anthropicApi: ModelSource<AnthropicApi> = {
  name: providerName,
  strongestModel: strongestClaudeModel,
  isConnected: Effect.flatMap(AnthropicApi, ({ connection }) =>
    Effect.map(connection, Option.isSome),
  ),
  forget: Effect.flatMap(AnthropicApi, ({ forget }) => forget),
  list: Effect.gen(function* () {
    const { url, key } = Option.getOrThrow(yield* (yield* AnthropicApi).connection);
    const { data } = yield* listed(
      Models,
      HttpClientRequest.get(`${url}/v1/models`).pipe(
        HttpClientRequest.setUrlParams({ limit: "1000" }),
        HttpClientRequest.setHeaders({
          "x-api-key": Redacted.value(key),
          "anthropic-version": "2023-06-01",
        }),
      ),
    );

    return data.map(({ id, display_name: label, capabilities }) => {
      const effort = capabilities?.effort;

      return {
        name: id,
        label,
        ...(effort === undefined
          ? {}
          : { efforts: ReasoningEffort.literals.filter((level) => effort[level]?.supported) }),
      };
    });
  }).pipe(Effect.mapError((cause) => new NotListed({ cause }))),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const connection = Option.getOrThrow(yield* (yield* AnthropicApi).connection);
      const model = name || connection.model;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: anthropic({
          model,
          contextWindow: model === connection.model ? connection.contextWindow : undefined,
          apiKey: connection.key,
          apiUrl: connection.url,
          effort,
        }),
      };
    }),
};
