import { Context, Effect, Layer, Option } from "effect";
import type { LanguageModel } from "effect/ai";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { ClaudeConversations, claudePlan, type CurrentThread } from "#claude-code/model.ts";
import { anthropic, chatGpt, defaultModel, type Model, openAi } from "./model.ts";

/**
 * Whichever model is connected now: OpenAI's API, Anthropic's, the owner's ChatGPT plan, once
 * signed in, or their Claude plan. Connecting one forgets the others, so the one connected last is
 * used.
 */
export class Models extends Context.Service<
  Models,
  {
    /**
     * The model to ask, or none until one is connected. Chosen again each time, so a step uses
     * what was connected before it started.
     */
    readonly current: Effect.Effect<
      Option.Option<Layer.Layer<Model | LanguageModel.LanguageModel, never, CurrentThread>>
    >;
  }
>()("lumkin/Models") {}

/** Whether a model can be asked yet. Until then, messages wait. */
export const connected = Effect.flatMap(Models, ({ current }) =>
  Effect.map(current, Option.isSome),
);

/** `chatGptUrl` is where the plan's model is asked, given for tests. */
export const layer = (chatGptUrl = "https://api.openai.com/v1") =>
  Layer.effect(
    Models,
    Effect.gen(function* () {
      const plan = yield* ChatGpt;
      const api = yield* OpenAiApi;
      const anthropicApi = yield* AnthropicApi;
      const claude = yield* ClaudePlan;
      const conversations = yield* ClaudeConversations;
      const onPlan = chatGpt({ model: defaultModel, apiUrl: chatGptUrl }).pipe(
        Layer.provide(Layer.succeed(ChatGpt, plan)),
      );

      const current = Effect.gen(function* () {
        const connection = yield* api.connection;

        if (Option.isSome(connection)) {
          return Option.some(
            openAi({
              model: connection.value.model,
              contextWindow: connection.value.contextWindow,
              apiKey: connection.value.key,
              apiUrl: connection.value.url,
            }),
          );
        }

        const anthropicConnection = yield* anthropicApi.connection;

        if (Option.isSome(anthropicConnection)) {
          return Option.some(
            anthropic({
              model: anthropicConnection.value.model,
              contextWindow: anthropicConnection.value.contextWindow,
              apiKey: anthropicConnection.value.key,
              apiUrl: anthropicConnection.value.url,
            }),
          );
        }

        const claudeConnection = yield* claude.connection;

        if (Option.isSome(claudeConnection)) {
          return Option.some(
            claudePlan(claudeConnection.value).pipe(
              Layer.provide(Layer.succeed(ClaudeConversations, conversations)),
            ),
          );
        }

        return (yield* plan.signedIn) ? Option.some(onPlan) : Option.none();
      }).pipe(
        // Lumkin's own fault if it can't tell.
        Effect.orDie,
      );

      return Models.of({ current });
    }),
  );

/** OpenAI's and Anthropic's APIs, and the ChatGPT plan at OpenAI itself. */
export const ConnectedModels = layer();
