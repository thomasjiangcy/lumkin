import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { LumkinApi } from "@lumkin/api";
import { changeSetting } from "#settings.ts";
import { switchModel } from "#thread/answers.ts";
import { threadNumber } from "#thread/threads.ts";

export const ModelHandlers = HttpApiBuilder.group(LumkinApi, "model", (handlers) =>
  handlers
    .handle("use", ({ payload }) =>
      changeSetting("model.provider", payload.provider).pipe(
        Effect.asVoid,
        Effect.catchTag("CantChange", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
        Effect.orDie,
      ),
    )
    .handle("acceptSwitch", ({ params }) =>
      Effect.flatMap(Effect.orDie(threadNumber(params.id)), (id) =>
        Effect.orDie(switchModel(id, params.toolCallId)),
      ).pipe(Effect.flatMap((switched) => (switched ? Effect.void : new HttpApiError.NotFound()))),
    ),
);
