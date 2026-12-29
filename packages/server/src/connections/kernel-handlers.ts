import { Effect } from "effect";
import { HttpApiBuilder, HttpApiError } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { connectedResult } from "#kernel/connector.ts";
import { nowConnected } from "#thread/answers.ts";
import { Kernel } from "./kernel.ts";

export const KernelHandlers = HttpApiBuilder.group(
  MemberApi,
  "kernel",
  Effect.fn(function* (handlers) {
    const kernel = yield* Kernel;

    return handlers.handle("connect", ({ payload }) =>
      Effect.gen(function* () {
        yield* kernel.creditLeft(payload.key).pipe(
          Effect.catchTags({
            KernelKeyRefused: ({ why }) =>
              why === "wrong"
                ? Effect.fail(new HttpApiError.BadRequest())
                : Effect.fail(new HttpApiError.UnprocessableEntity()),
            KernelFailed: ({ message }) =>
              Effect.andThen(
                Effect.logWarning(`Couldn't check the Kernel key: ${message}`),
                Effect.fail(new HttpApiError.ServiceUnavailable()),
              ),
          }),
        );
        yield* Effect.orDie(kernel.connect(payload.key));
        yield* Effect.orDie(nowConnected({ kind: "browser" }, connectedResult));
      }),
    );
  }),
);
