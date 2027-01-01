import { Effect, Option } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { ApplePush } from "#connections/apple-push.ts";
import { isOperator } from "#control/members.ts";
import { forgetPushDevice, keepPushDevice, pushDeviceOf } from "#control/push-devices.ts";
import { sessionToken } from "#login/while-signed-in.ts";
import { stillUnread } from "./told.ts";

export const NotificationsHandlers = HttpApiBuilder.group(
  MemberApi,
  "notifications",
  Effect.fn(function* (handlers) {
    const { key, accepted } = yield* ApplePush;

    return handlers
      .handle("state", () =>
        Effect.gen(function* () {
          const device = yield* Effect.flatMap(sessionToken, pushDeviceOf);
          const isAccepted = Option.match(device, {
            onNone: () => Effect.succeed(true),
            onSome: accepted,
          });

          return {
            on: Option.isSome(device),
            ready: Option.isSome(yield* key) && (yield* isAccepted),
            canSetUp: yield* isOperator,
          };
        }).pipe(Effect.orDie),
      )
      .handle("unread", () => Effect.orDie(stillUnread))
      .handle("turnOn", ({ payload }) =>
        Effect.flatMap(sessionToken, (token) => keepPushDevice(token, payload)).pipe(Effect.orDie),
      )
      .handle("turnOff", () => Effect.flatMap(sessionToken, forgetPushDevice).pipe(Effect.orDie));
  }),
);
