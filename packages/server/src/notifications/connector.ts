import { Effect, Option } from "effect";

import { type Connector, unlessOperator } from "#connections/connectors.ts";
import { Control } from "#control/control.ts";
import { isRelayed, pushDevicesOf } from "#control/push-devices.ts";
import { Member } from "#member/member.ts";

const blockedReason = Effect.gen(function* () {
  const { id } = yield* Member;
  const notOperator = yield* unlessOperator(
    "Only the person who runs this Lumkin can set up notifications, for everyone.",
  );

  if (Option.isSome(notOperator)) {
    return notOperator;
  }
  const devices = yield* Effect.orDie(pushDevicesOf(id));

  if (devices.some((device) => !isRelayed(device))) {
    return Option.none();
  }

  return Option.some(
    devices.length > 0
      ? "There's nothing to set up: notifications are already on in their Lumkin app, which doesn't need a key."
      : "They have to turn on notifications in the Lumkin app on their phone first. If the app still needs a key after that, they can ask again.",
  );
});

export const notificationsConnector = Effect.map(
  Effect.context<Control | Member>(),
  (context): Connector => ({
    name: "notifications",
    about:
      "\"notifications\" is a key from the owner's Apple developer account, which lets a Lumkin app they built themselves notify everyone here on their iPhones and iPads. It's set up once. The Lumkin app from TestFlight or the App Store doesn't need it.",
    blockedReason: Effect.provide(blockedReason, context),
  }),
);
