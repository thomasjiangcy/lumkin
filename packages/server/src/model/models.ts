import { Context, Effect, Layer, Option, Stream } from "effect";
import { LanguageModel } from "effect/ai";
import { SqlClient } from "effect/sql";

import { AnthropicApi } from "#connections/anthropic-api.ts";
import { ClaudePlan } from "#connections/claude-plan.ts";
import { ChatGpt } from "#connections/chatgpt.ts";
import { OpenAiApi } from "#connections/openai-api.ts";
import { ClaudeConversations, claudePlan } from "#claude-code/model.ts";
import { readSettings } from "#settings.ts";
import {
  anthropic,
  chatGpt,
  CurrentThread,
  defaultModel,
  type Effort,
  effortFor,
  type Model,
  openAi,
  smallClaudeModel,
  smallModel,
  strongestClaudeModel,
  strongestModel,
} from "./model.ts";
import { connectedProviders, type Provider } from "./providers.ts";

const smallModels: Partial<Record<Provider, string>> = {
  claude_plan: smallClaudeModel,
  chatgpt_plan: smallModel,
};

const strongestModels: Partial<Record<Provider, string>> = {
  claude_plan: strongestClaudeModel,
  anthropic_api: strongestClaudeModel,
  chatgpt_plan: strongestModel,
};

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

    const asked = (provider: Provider, name: string, chosen: Effort | undefined) =>
      Effect.gen(function* () {
        switch (provider) {
          case "openai_api": {
            const connection = Option.getOrThrow(yield* api.connection);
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
          }
          case "anthropic_api": {
            const connection = Option.getOrThrow(yield* anthropicApi.connection);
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
          }
          case "claude_plan": {
            const connection = Option.getOrThrow(yield* claude.connection);
            const model = name || connection.model;
            const effort = effortFor(model, chosen);
            return {
              name: model,
              effort,
              layer: claudePlan({ model, effort }).pipe(
                Layer.provide(Layer.succeed(ClaudeConversations, conversations)),
              ),
            };
          }
          case "chatgpt_plan": {
            const model = name || defaultModel;
            const effort = effortFor(model, chosen);
            return {
              name: model,
              effort,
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

      const chosen = yield* asked(
        provider,
        settings["model.name"],
        settings["model.reasoning_effort"] || undefined,
      );
      const smaller = smallModels[provider];
      const { layer: small } =
        smaller === undefined ? chosen : yield* asked(provider, smaller, undefined);

      return Option.some({ provider, ...chosen, small });
    }).pipe(Effect.provide(services), Effect.orDie);

    const strongest = Effect.map(currentProvider, (provider) => {
      const name = provider === undefined ? undefined : strongestModels[provider];

      return provider === undefined || name === undefined
        ? Option.none()
        : Option.some({ provider, name, effort: "medium" as const });
    }).pipe(Effect.provide(services), Effect.orDie);

    const chosen = ({ provider, name, effort }: Named) =>
      Effect.gen(function* () {
        return (yield* connectedProviders).includes(provider)
          ? Option.some((yield* asked(provider, name, effort)).layer)
          : Option.none();
      }).pipe(Effect.provide(services), Effect.orDie);

    const check = (name: string, effort: Effort | undefined) =>
      Effect.gen(function* () {
        const provider = yield* Effect.orDie(currentProvider);

        if (provider === undefined) {
          return yield* Effect.fail("No model is connected.");
        }
        const { name: model, layer } = yield* Effect.orDie(asked(provider, name, effort));

        if (provider === "claude_plan" && effort !== undefined) {
          const listed = yield* Effect.mapError(conversations.models, (error) => error.message);
          const levels = listed.find(
            ({ value, resolvedModel }) => value === model || resolvedModel === model,
          )?.supportedEffortLevels;

          if (levels !== undefined && !levels.includes(effort)) {
            return yield* Effect.fail(
              `${model} doesn't take ${effort} effort. It takes ${levels.join(", ") || "none"}.`,
            );
          }
        }

        yield* Stream.runDrain(LanguageModel.streamText({ prompt: "Say ok." })).pipe(
          Effect.provide(layer),
          Effect.provideService(CurrentThread, "check"),
          Effect.mapError((error) => `${model} didn't answer: ${error.message}`),
        );
      }).pipe(Effect.provide(services), Effect.withSpan("models.check"));

    return Models.of({ current, strongest, chosen, check });
  });

type Named = {
  readonly provider: Provider;
  readonly name: string;
  readonly effort?: Effort | undefined;
};

export type AnswersFrom = Layer.Layer<Model | LanguageModel.LanguageModel, never, CurrentThread>;

export class Models extends Context.Service<
  Models,
  {
    readonly current: Effect.Effect<
      Option.Option<{
        readonly provider: Provider;
        readonly name: string;
        readonly effort: Effort | undefined;
        readonly layer: AnswersFrom;
        readonly small: AnswersFrom;
      }>
    >;
    readonly strongest: Effect.Effect<Option.Option<Named>>;
    readonly chosen: (named: Named) => Effect.Effect<Option.Option<AnswersFrom>>;
    readonly check: (name: string, effort: Effort | undefined) => Effect.Effect<void, string>;
  }
>()("lumkin/Models") {
  static readonly layerAt = (chatGptUrl = "https://api.openai.com/v1") =>
    Layer.effect(Models, make(chatGptUrl));

  static readonly layer = Models.layerAt();
}

export const currentProvider = Effect.gen(function* () {
  const connected: ReadonlyArray<Provider> = yield* connectedProviders;
  const { "model.provider": chosen } = yield* readSettings();

  return chosen !== "" && connected.includes(chosen) ? chosen : connected[0];
});

export const connected = Effect.flatMap(Models, ({ current }) =>
  Effect.map(current, Option.isSome),
);

export const refusedProvider = Effect.fn("models.refusedProvider")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [latest] = yield* sql<{
    readonly reason: string | null;
    readonly provider: string | null;
    readonly createdAt: number;
  }>`
    select json_extract(data, '$.error.reason') as reason,
      json_extract(data, '$.error.provider') as provider, created_at as createdAt
    from events where type = 'model-responded' and data ->> 'lentBy' is null order by seq desc limit 1
  `;
  const [chosen] = yield* sql<{ readonly changedAt: number }>`
    select changed_at as changedAt from settings where key = 'model.provider'
  `;

  return latest?.reason === "AuthenticationError" && latest.createdAt > (chosen?.changedAt ?? 0)
    ? latest.provider
    : null;
});
