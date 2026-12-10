import { Context, Effect, Layer, Option } from "effect";
import type { LanguageModel } from "effect/ai";
import type { SqlClient } from "effect/sql";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { ClaudeConversations, claudePlan, type CurrentThread } from "#claude-code/model.ts";
import { readSettings } from "#settings.ts";
import { anthropic, chatGpt, defaultModel, type Model, openAi } from "./model.ts";
import { connectedProviders, type Provider } from "./providers.ts";

const make = (chatGptUrl: string) =>
  Effect.gen(function* () {
    const plan = yield* ChatGpt;
    const api = yield* OpenAiApi;
    const anthropicApi = yield* AnthropicApi;
    const claude = yield* ClaudePlan;
    const conversations = yield* ClaudeConversations;
    const onPlan = chatGpt({ model: defaultModel, apiUrl: chatGptUrl }).pipe(
      Layer.provide(Layer.succeed(ChatGpt, plan)),
    );

    const services = yield* Effect.context<
      ChatGpt | OpenAiApi | AnthropicApi | ClaudePlan | SqlClient.SqlClient
    >();

    const asked = (provider: Provider) =>
      Effect.gen(function* () {
        switch (provider) {
          case "openai_api": {
            const connection = Option.getOrThrow(yield* api.connection);
            return {
              name: connection.model,
              layer: openAi({
                model: connection.model,
                contextWindow: connection.contextWindow,
                apiKey: connection.key,
                apiUrl: connection.url,
              }),
            };
          }
          case "anthropic_api": {
            const connection = Option.getOrThrow(yield* anthropicApi.connection);
            return {
              name: connection.model,
              layer: anthropic({
                model: connection.model,
                contextWindow: connection.contextWindow,
                apiKey: connection.key,
                apiUrl: connection.url,
              }),
            };
          }
          case "claude_plan": {
            const connection = Option.getOrThrow(yield* claude.connection);
            return {
              name: connection.model,
              layer: claudePlan(connection).pipe(
                Layer.provide(Layer.succeed(ClaudeConversations, conversations)),
              ),
            };
          }
          case "chatgpt_plan":
            return { name: defaultModel, layer: onPlan };
        }
      });

    const current = Effect.gen(function* () {
      const provider = yield* currentProvider;

      if (provider === undefined) {
        return Option.none();
      }

      return Option.some({ provider, ...(yield* asked(provider)) });
    }).pipe(
      Effect.provide(services),
      // Lumkin's own fault if it can't tell.
      Effect.orDie,
    );

    return Models.of({ current });
  });

/**
 * The model Lumkin thinks with: through the provider `model.provider` names, or, when it names
 * none that's connected, the first connected of OpenAI's API, Anthropic's, the owner's Claude plan
 * and their ChatGPT plan.
 */
export class Models extends Context.Service<
  Models,
  {
    /**
     * The model to ask, its name and whose it is, or none until one is connected. Chosen again
     * each time, so a step uses what was connected and set before it started.
     */
    readonly current: Effect.Effect<
      Option.Option<{
        readonly provider: Provider;
        readonly name: string;
        readonly layer: Layer.Layer<Model | LanguageModel.LanguageModel, never, CurrentThread>;
      }>
    >;
  }
>()("lumkin/Models") {
  /** `chatGptUrl` is where the plan's model is asked, given for tests. */
  static readonly layerAt = (chatGptUrl = "https://api.openai.com/v1") =>
    Layer.effect(Models, make(chatGptUrl));

  /** OpenAI's and Anthropic's APIs, and the ChatGPT plan at OpenAI itself. */
  static readonly layer = Models.layerAt();
}

/**
 * The provider Lumkin thinks with: the one `model.provider` names, if connected, else the first
 * connected. None until one is.
 */
export const currentProvider = Effect.gen(function* () {
  const connected: ReadonlyArray<Provider> = yield* connectedProviders;
  const { "model.provider": chosen } = yield* readSettings();

  return chosen !== "" && connected.includes(chosen) ? chosen : connected[0];
});

/** Whether a model can be asked yet. Until then, messages wait. */
export const connected = Effect.flatMap(Models, ({ current }) =>
  Effect.map(current, Option.isSome),
);
