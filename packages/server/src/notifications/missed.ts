import { Clock, Effect, Option } from "effect";

import { isMissing, pushDevicesOf } from "#control/push-devices.ts";
import { inTheDay } from "#looks/times.ts";
import { Member } from "#member/member.ts";
import { ownersZone } from "#settings.ts";
import { sayOnce } from "#thread/own-messages.ts";
import { ownersWords } from "#words.ts";
import { privateThread } from "./place.ts";

export const tellMissed = Effect.fn("notifications.tellMissed")(function* () {
  const { id } = yield* Member;
  const now = yield* Clock.currentTimeMillis;
  const devices = yield* pushDevicesOf(id);
  const since = devices.flatMap((device) =>
    device.missedAt !== null && isMissing(device, now) ? [device.missedAt] : [],
  );

  if (since.length === 0 || since.length < devices.length) {
    return Option.none<number>();
  }
  const day = inTheDay(now, yield* ownersZone);

  if (day !== now) {
    return Option.some(day);
  }
  const { notificationsMissed } = yield* ownersWords;

  yield* sayOnce(
    `notifications-missed:${Math.min(...since)}`,
    yield* privateThread(),
    notificationsMissed,
  );

  return Option.none<number>();
});
