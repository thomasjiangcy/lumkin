import { Context, Effect, Layer, Option, Stream } from "effect";
import { LanguageModel } from "effect/ai";
import { SqlClient } from "effect/sql";

import type { ListedModel } from "@lumkin/api";
import type { ClaudeConversations } from "#claude-code/model.ts";
import { readSettings } from "#settings.ts";
import { CurrentThread, type Effort, effortFor } from "./model.ts";
import { labelFor } from "./labels.ts";
import type { AnswersFrom, Listed } from "./providers/source.ts";
import {
  connectedProviders,
  type ModelConnections,
  type Provider,
  providers,
} from "./providers.ts";

const listsWithin = "15 seconds";

export const describe = ({ name, label, efforts }: Listed): typeof ListedModel.Type => ({
  name,
  label: label ?? labelFor(name),
  usualEffort: effortFor(name, undefined) ?? null,
  efforts: efforts ?? null,
});

const make = Effect.gen(function* () {
  const services = yield* Effect.context<
    ModelConnections | ClaudeConversations | SqlClient.SqlClient
  >();

  const current = Effect.gen(function* () {
    const provider = yield* currentProvider;

    if (provider === undefined) {
      return Option.none();
    }
    const settings = yield* readSettings();

    const chosen = yield* providers[provider].ask(
      settings["model.name"],
      settings["model.reasoning_effort"] || undefined,
    );
    const smaller = providers[provider].smallModel;
    const { layer: small } =
      smaller === undefined ? chosen : yield* providers[provider].ask(smaller, undefined);

    return Option.some({ provider, ...chosen, small });
  }).pipe(Effect.provide(services), Effect.orDie);

  const strongest = Effect.map(currentProvider, (provider) => {
    const name = provider === undefined ? undefined : providers[provider].strongestModel;

    return provider === undefined || name === undefined
      ? Option.none()
      : Option.some({ provider, name, effort: "medium" as const });
  }).pipe(Effect.provide(services), Effect.orDie);

  const chosen = ({ provider, name, effort }: Named) =>
    Effect.gen(function* () {
      return (yield* connectedProviders).includes(provider)
        ? Option.some((yield* providers[provider].ask(name, effort)).layer)
        : Option.none();
    }).pipe(Effect.provide(services), Effect.orDie);

  const listOf = (provider: Provider) =>
    providers[provider].list.pipe(
      Effect.timeout(listsWithin),
      Effect.tapError((cause) => Effect.logWarning(`Couldn't list ${provider}'s models`, cause)),
      Effect.option,
      Effect.map(Option.map((models) => models.map(describe))),
      Effect.provide(services),
      Effect.withSpan("models.list", { attributes: { provider } }),
    );

  const check = (name: string, effort: Effort | undefined, from?: Provider) =>
    Effect.gen(function* () {
      const provider = from ?? (yield* Effect.orDie(currentProvider));

      if (provider === undefined) {
        return yield* Effect.fail("No model is connected.");
      }
      const { name: model, layer } = yield* Effect.orDie(providers[provider].ask(name, effort));

      if (effort !== undefined) {
        const levels = Option.getOrUndefined(yield* listOf(provider))?.find(
          (listed) => listed.name === model,
        )?.efforts;

        if (levels != null && !levels.includes(effort)) {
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

  return Models.of({ current, strongest, chosen, check, listOf });
});

type Named = {
  readonly provider: Provider;
  readonly name: string;
  readonly effort?: Effort | undefined;
};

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
    readonly check: (
      name: string,
      effort: Effort | undefined,
      provider?: Provider,
    ) => Effect.Effect<void, string>;
    readonly listOf: (
      provider: Provider,
    ) => Effect.Effect<Option.Option<ReadonlyArray<typeof ListedModel.Type>>>;
  }
>()("lumkin/Models") {
  static readonly layer = Layer.effect(Models, make);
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
