import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";

import { MemberApi } from "@lumkin/api";
import { forgetPushDevice, keepPushDevice } from "#control/push-devices.ts";
import { sessionToken } from "#login/while-signed-in.ts";

export const NotificationsHandlers = HttpApiBuilder.group(MemberApi, "notifications", (handlers) =>
  handlers
    .handle("turnOn", ({ payload }) =>
      Effect.flatMap(sessionToken, (token) => keepPushDevice(token, payload)).pipe(Effect.orDie),
    )
    .handle("turnOff", () => Effect.flatMap(sessionToken, forgetPushDevice).pipe(Effect.orDie)),
);
