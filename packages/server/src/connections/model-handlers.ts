import { Effect, Option } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { describe, Models } from "#model/models.ts";
import { connectedProviders } from "#model/providers.ts";
import { chooseModel, updateSetting } from "#settings.ts";
import { switchModel } from "#thread/answers.ts";
import { threadIn } from "#thread/threads.ts";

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
    .handle("choose", ({ payload }) =>
      chooseModel(payload).pipe(
        Effect.catchTag("CantChange", ({ why }) =>
          Effect.andThen(
            Effect.logWarning(`Couldn't change the main model: ${why}`),
            Effect.fail(new HttpApiError.UnprocessableEntity()),
          ),
        ),
        Effect.catchTag(["SqlError"], Effect.die),
      ),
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
