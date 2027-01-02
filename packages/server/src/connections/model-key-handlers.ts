import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { modelConnected } from "#model/connector.ts";
import { listWith } from "#model/providers.ts";
import { ModelKeys } from "./model-keys.ts";

export const ModelKeyHandlers = HttpApiBuilder.group(
  MemberApi,
  "modelKeys",
  Effect.fn(function* (handlers) {
    const modelKeys = yield* ModelKeys;

    return handlers.handle("connect", ({ payload: { provider, ...key } }) =>
      Effect.gen(function* () {
        yield* listWith[provider](key).pipe(
          Effect.timeout("15 seconds"),
          Effect.tapError((error) =>
            Effect.logWarning(`Couldn't check the key for ${provider}`, error),
          ),
          Effect.mapError((error) =>
            error._tag === "NotListed" && error.refused
              ? new HttpApiError.BadRequest()
              : new HttpApiError.ServiceUnavailable(),
          ),
        );
        yield* Effect.orDie(modelKeys.connect(provider, key));
        yield* Effect.orDie(modelConnected(provider));
      }),
    );
  }),
);
