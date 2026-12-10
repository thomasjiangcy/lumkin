import { Context, Effect, Layer, Option, Stream } from "effect";
import { LanguageModel } from "effect/ai";
import type { SqlClient } from "effect/sql";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { ClaudeConversations, claudePlan, CurrentThread } from "#claude-code/model.ts";
import { readSettings } from "#settings.ts";
import { anthropic, chatGpt, defaultModel, type Effort, type Model, openAi } from "./model.ts";
import { connectedProviders, type Provider } from "./providers.ts";

const make = (chatGptUrl: string) =>
  Effect.gen(function* () {
    const plan = yield* ChatGpt;
    const api = yield* OpenAiApi;
    const anthropicApi = yield* AnthropicApi;
    const claude = yield* ClaudePlan;
    const conversations = yield* ClaudeConversations;

    const services = yield* Effect.context<
      ChatGpt | OpenAiApi | AnthropicApi | ClaudePlan | SqlClient.SqlClient
    >();

    const asked = (provider: Provider, name: string, effort: Effort | undefined) =>
      Effect.gen(function* () {
        switch (provider) {
          case "openai_api": {
            const connection = Option.getOrThrow(yield* api.connection);
            const model = name || connection.model;
            return {
              name: model,
              layer: openAi({
                model,
                contextWindow: model === connection.model ? connection.contextWindow : undefined,
                apiKey: connection.key,
                apiUrl: connection.url,
                reasoning: effort === undefined ? undefined : { effort },
              }),
            };
          }
          case "anthropic_api": {
            const connection = Option.getOrThrow(yield* anthropicApi.connection);
            const model = name || connection.model;
            return {
              name: model,
              layer: anthropic({
                model,
                contextWindow: model === connection.model ? connection.contextWindow : undefined,
                apiKey: connection.key,
                apiUrl: connection.url,
                effort,
              }),
            };
          }
          case "claude_plan": {
            const connection = Option.getOrThrow(yield* claude.connection);
            const model = name || connection.model;
            return {
              name: model,
              layer: claudePlan({ model, effort }).pipe(
                Layer.provide(Layer.succeed(ClaudeConversations, conversations)),
              ),
            };
          }
          case "chatgpt_plan": {
            const model = name || defaultModel;
            return {
              name: model,
              layer: chatGpt({ model, apiUrl: chatGptUrl, effort }).pipe(
                Layer.provide(Layer.succeed(ChatGpt, plan)),
              ),
            };
          }
        }
      });

    const current = Effect.gen(function* () {
      const provider = yield* currentProvider;

      if (provider === undefined) {
        return Option.none();
      }
      const settings = yield* readSettings();

      return Option.some({
        provider,
        ...(yield* asked(
          provider,
          settings["model.name"],
          settings["model.reasoning_effort"] || undefined,
        )),
      });
    }).pipe(
      Effect.provide(services),
      // Lumkin's own fault if it can't tell.
      Effect.orDie,
    );

    const check = (name: string, effort: Effort | undefined) =>
      Effect.gen(function* () {
        const provider = yield* Effect.orDie(currentProvider);

        if (provider === undefined) {
          return yield* Effect.fail("No model is connected.");
        }
        const { name: model, layer } = yield* Effect.orDie(asked(provider, name, effort));

        if (provider === "claude_plan") {
          const offered = yield* Effect.mapError(conversations.models, (error) => error.message);
          const found = offered.find(
            ({ value, resolvedModel }) => value === model || resolvedModel === model,
          );
          if (found === undefined) {
            return yield* Effect.fail(
              `The owner's Claude plan has no model called ${model}. It has ${offered.map(({ value, resolvedModel }) => resolvedModel ?? value).join(", ")}.`,
            );
          }
          const levels = found.supportedEffortLevels ?? [];
          if (effort !== undefined && !levels.includes(effort)) {
            return yield* Effect.fail(
              `${model} doesn't take ${effort} effort. It takes ${levels.join(", ") || "none"}.`,
            );
          }
          return;
        }

        yield* Stream.runDrain(LanguageModel.streamText({ prompt: "Say ok." })).pipe(
          Effect.provide(layer),
          Effect.provideService(CurrentThread, 0),
          Effect.mapError((error) => `${model} didn't answer: ${error.message}`),
        );
      }).pipe(Effect.provide(services), Effect.withSpan("models.check"));

    return Models.of({ current, check });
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
    /**
     * Fails with why, if the current provider has no model `name` (empty, the one it was
     * connected with) or it doesn't take `effort`. Claude's plan says from its list of models;
     * any other is asked once.
     */
    readonly check: (name: string, effort: Effort | undefined) => Effect.Effect<void, string>;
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
