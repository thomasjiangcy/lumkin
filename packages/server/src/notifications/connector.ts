import { Effect, Option } from "effect";

import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { pushDevicesOf } from "#control/push-devices.ts";
import { Member } from "#member/member.ts";

const blockedReason = Effect.gen(function* () {
  const { id } = yield* Member;
  const notOperator = yield* unlessOperator(
    "Only the person who runs this Lumkin can set up notifications, for everyone.",
  );

  return Option.isSome(notOperator) || (yield* Effect.orDie(pushDevicesOf(id))).length > 0
    ? notOperator
    : Option.some(
        "They have to turn on notifications in the Lumkin app on their phone first, and then ask again.",
      );
});

export const notificationsConnector = Effect.map(
  Effect.context<Control | Member>(),
  (context): Connector => ({
    name: "notifications",
    about:
      "\"notifications\" is a key from the owner's Apple developer account, which lets the Lumkin app notify everyone here on their iPhones and iPads. It's set up once.",
    blockedReason: Effect.provide(blockedReason, context),
  }),
);
