import { Context, Effect, Layer, Option } from "effect";
import type { LanguageModel } from "effect/ai";

import { ChatGpt } from "#connections/chatgpt.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { chatGpt, defaultModel, type Model, openAi } from "./model.ts";

/**
 * Whichever model is connected now: OpenAI's API, or else the owner's ChatGPT plan, once signed
 * in. Connecting one forgets the other, so the one connected last is used.
 */
export class Models extends Context.Service<
  Models,
  {
    /**
     * The model to ask, or none until one is connected. Chosen again each time, so a step uses
     * what was connected before it started.
     */
    readonly current: Effect.Effect<
      Option.Option<Layer.Layer<Model | LanguageModel.LanguageModel>>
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

        return (yield* plan.signedIn) ? Option.some(onPlan) : Option.none();
      }).pipe(
        // Lumkin's own fault if it can't tell.
        Effect.orDie,
      );

      return Models.of({ current });
    }),
  );

/** OpenAI's API, and the ChatGPT plan at OpenAI itself. */
export const ConnectedModels = layer();
