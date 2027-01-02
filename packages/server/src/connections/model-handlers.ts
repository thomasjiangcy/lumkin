import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { type MainModel, MemberApi } from "@lumkin/api";
import { describe, Models } from "#model/models.ts";
import { connectedProviders, providers } from "#model/providers.ts";
import { chooseModel, updateSetting } from "#settings.ts";
import { carryOn, switchModel } from "#thread/answers.ts";
import { acceptAsk, openAsks } from "#thread/asks.ts";
import { threadIn } from "#thread/threads.ts";

export const chosenResult = ({ provider, name, effort }: typeof MainModel.Type) =>
  `The owner chose ${name} on their ${providers[provider].name} for you to think with${
    effort === null ? "" : `, at ${effort} effort`
  }.`;

export const ModelHandlers = HttpApiBuilder.group(MemberApi, "model", (handlers) =>
  handlers
    .handle("chosen", () =>
      Effect.gen(function* () {
        const { current } = yield* Models;
        const main = Option.map(yield* current, ({ provider, name, effort }) => ({
          provider,
          name,
          effort: effort ?? null,
          model: describe({ name }),
        }));

        return { main: Option.getOrNull(main), connected: yield* connectedProviders };
      }).pipe(Effect.orDie),
    )
    .handle("available", () =>
      Effect.gen(function* () {
        const { listOf } = yield* Models;

        return yield* Effect.forEach(
          yield* connectedProviders,
          (provider) =>
            Effect.map(listOf(provider), (models) => ({
              provider,
              models: Option.getOrNull(models),
            })),
          { concurrency: "unbounded" },
        );
      }).pipe(Effect.orDie),
    )
    .handle("choose", ({ payload: { asked, ...main } }) =>
      Effect.gen(function* () {
        const threadId = asked && (yield* Effect.orDie(threadIn(asked.thread)));
        const asks = threadId === undefined ? [] : yield* Effect.orDie(openAsks(threadId));

        if (
          asked !== undefined &&
          !asks.some((ask) => ask.kind === "models" && ask.toolCallId === asked.toolCallId)
        ) {
          return yield* new HttpApiError.NotFound();
        }
        yield* chooseModel(main).pipe(
          Effect.catchTag("CantChange", ({ why }) =>
            Effect.andThen(
              Effect.logWarning(`Couldn't change the main model: ${why}`),
              Effect.fail(new HttpApiError.UnprocessableEntity()),
            ),
          ),
          Effect.catchTag("SqlError", Effect.die),
        );
        if (asked !== undefined && threadId !== undefined) {
          yield* Effect.orDie(acceptAsk(threadId, asked.toolCallId, chosenResult(main)));
          yield* Effect.orDie(carryOn(threadId));
        }
      }),
    )
    .handle("use", ({ payload }) =>
      updateSetting("model.provider", payload.provider).pipe(
        Effect.asVoid,
        Effect.catchTag("CantChange", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
        Effect.orDie,
      ),
    )
    .handle("acceptSwitch", ({ params }) =>
      Effect.flatMap(Effect.orDie(threadIn(params.id)), (id) =>
        Effect.orDie(switchModel(id, params.toolCallId)),
      ).pipe(Effect.flatMap((switched) => (switched ? Effect.void : new HttpApiError.NotFound()))),
    ),
);
