import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { threadIn } from "#thread/threads.ts";
import { give } from "./given.ts";

export const CredentialsHandlers = HttpApiBuilder.group(MemberApi, "credentials", (handlers) =>
  handlers.handle("give", ({ params, payload }) =>
    Effect.flatMap(threadIn(params.id), (id) => give(id, params.toolCallId, payload.values)).pipe(
      Effect.catchTag("NotGiven", () => Effect.fail(new HttpApiError.UnprocessableEntity())),
      Effect.catchIf(
        (error) => error._tag !== "UnprocessableEntity",
        (error) => Effect.die(error),
      ),
      Effect.flatMap((given) => (given ? Effect.void : new HttpApiError.NotFound())),
    ),
  ),
);
