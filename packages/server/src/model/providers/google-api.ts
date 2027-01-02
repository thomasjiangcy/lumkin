import { Effect, Option, Redacted, Schema } from "effect";
import { Prompt } from "effect/ai";
import { HttpClientRequest } from "effect/http";

import { type KeptKey, ModelKeys } from "#connections/model-keys.ts";
import { type Effort, effortFor, inChatFormat } from "#model/model.ts";
import { listed } from "./listed.ts";
import { type ModelSource, NotListed } from "./source.ts";

export const googleUrl = "https://generativelanguage.googleapis.com/v1beta";

const defaultModel = "gemini-helium";
const contextWindow = 1_048_576;

const Models = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      displayName: Schema.optionalKey(Schema.String),
      supportedGenerationMethods: Schema.optionalKey(Schema.Array(Schema.String)),
      thinking: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});

export const canChat = (name: string) =>
  name.startsWith("gemini-") &&
  !/image|banana|tts|audio|live|embedding|robotics|computer-use|customtools|-\d{3}$|-latest$/.test(
    name,
  );

const thinksHardest = /^gemini-(helium|4-neon|4-hydrogen)/;

const effortsOf = (name: string): ReadonlyArray<Effort> => [
  "low",
  "medium",
  "high",
  ...(thinksHardest.test(name) ? (["xhigh"] as const) : []),
];

const unsigned = { google: { thought_signature: "skip_thought_signature_validator" } };

export const signingOthersCalls = (prompt: Prompt.Prompt) =>
  Prompt.fromMessages(
    prompt.content.map((message) => {
      if (message.role !== "assistant") {
        return message;
      }
      const first = message.content.find((part) => part.type === "tool-call");

      return first === undefined || first.options["openai-compat"]?.extraContent != null
        ? message
        : Prompt.makeMessage("assistant", {
            content: message.content.map((part) =>
              part === first
                ? Prompt.makePart("tool-call", {
                    id: first.id,
                    name: first.name,
                    params: first.params,
                    providerExecuted: first.providerExecuted,
                    options: { "openai-compat": { extraContent: unsigned } },
                  })
                : part,
            ),
          });
    }),
  );

export const listedWith = ({ key, url = googleUrl }: KeptKey) =>
  listed(
    Models,
    HttpClientRequest.get(`${url}/models`).pipe(
      HttpClientRequest.setUrlParams({ pageSize: "1000" }),
      HttpClientRequest.setHeader("x-goog-api-key", Redacted.value(key)),
    ),
  ).pipe(
    Effect.map(({ models }) =>
      models.map(({ name, displayName, ...model }) => ({
        ...model,
        name: name.replace(/^models\//, ""),
        label: displayName,
      })),
    ),
    Effect.mapError((cause) => new NotListed({ cause })),
  );

export const modelsWith = (key: KeptKey) =>
  Effect.map(listedWith(key), (models) =>
    models.flatMap(({ name, label, supportedGenerationMethods, thinking }) =>
      canChat(name) && supportedGenerationMethods?.includes("generateContent")
        ? [
            {
              name,
              ...(label === undefined ? {} : { label }),
              efforts: thinking === true ? effortsOf(name) : [],
            },
          ]
        : [],
    ),
  );

const kept = Effect.flatMap(ModelKeys, ({ keyFor }) => keyFor("google_api"));

export const googleApi: ModelSource<ModelKeys> = {
  name: "Google API",
  smallModel: "gemini-3.5-flash-lite",
  isConnected: Effect.map(kept, Option.isSome),
  forget: Effect.flatMap(ModelKeys, ({ forget }) => forget("google_api")),
  list: Effect.flatMap(
    Effect.mapError(kept, (cause) => new NotListed({ cause })),
    (key) => modelsWith(Option.getOrThrow(key)),
  ),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const { key, url = googleUrl } = Option.getOrThrow(yield* kept);
      const model = name || defaultModel;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: inChatFormat({
          provider: "google",
          connection: "google_api",
          model,
          contextWindow,
          apiKey: key,
          apiUrl: `${url}/openai`,
          effort,
          prepare: signingOthersCalls,
        }),
      };
    }),
};
