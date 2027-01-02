import { Context, Effect, Layer } from "effect";

import { ChatGpt, providerName } from "#connections/chatgpt.ts";
import { chatGpt, defaultModel, effortFor, smallModel, strongestModel } from "#model/model.ts";
import type { ModelSource } from "./source.ts";

export const ChatGptUrl = Context.Reference<string>("lumkin/model/ChatGptUrl", {
  defaultValue: () => "https://api.openai.com/v1",
});

export const chatGptPlan: ModelSource<ChatGpt> = {
  name: providerName,
  smallModel,
  strongestModel,
  isConnected: Effect.flatMap(ChatGpt, ({ signedIn }) => signedIn),
  forget: Effect.flatMap(ChatGpt, ({ forget }) => forget),
  list: Effect.succeed([defaultModel, strongestModel, smallModel].map((name) => ({ name }))),
  ask: (name, chosen) =>
    Effect.gen(function* () {
      const model = name || defaultModel;
      const effort = effortFor(model, chosen);

      return {
        name: model,
        effort,
        layer: chatGpt({ model, apiUrl: yield* ChatGptUrl, effort }).pipe(
          Layer.provide(Layer.succeed(ChatGpt, yield* ChatGpt)),
        ),
      };
    }),
};
