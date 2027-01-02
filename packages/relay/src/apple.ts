import { Option, Schema } from "effect";

import type { RelayNotification } from "@lumkin/api/relay.ts";
import type { Env } from "./env.ts";

type Delivery = "sent" | "gone" | "refused" | "too-many" | "unavailable";

const Refusal = Schema.fromJsonString(Schema.Struct({ reason: Schema.String }));

const goneReasons = new Set([
  "BadDeviceToken",
  "DeviceTokenNotForTopic",
  "ExpiredToken",
  "Unregistered",
]);

let held: { readonly value: string; readonly until: number } | undefined;

const providerToken = async ({ APPLE_TOKEN }: Env) => {
  if (held === undefined || held.until <= Date.now()) {
    held = await APPLE_TOKEN.getByName("apple").current();
  }
  return held.value;
};

const payloadOf = ({ urgent, sealed }: typeof RelayNotification.Type) => ({
  aps: {
    alert: { "loc-key": "notifications.new" },
    "mutable-content": 1,
    sound: "default",
    "interruption-level": urgent ? "time-sensitive" : "active",
  },
  sealed,
});

const meaningOf = (status: number, reason: string): Delivery => {
  if (status === 410 || goneReasons.has(reason)) {
    return "gone";
  }
  if (reason === "TooManyRequests") {
    return "too-many";
  }
  return status === 400 || status === 413 ? "refused" : "unavailable";
};

export const deliver = async (
  env: Env,
  token: string,
  notification: typeof RelayNotification.Type,
): Promise<Delivery> => {
  const authorization = `bearer ${await providerToken(env)}`;

  try {
    const response = await fetch(`${env.APPLE_PUSH_URL}/3/device/${token}`, {
      method: "POST",
      headers: {
        authorization,
        "apns-topic": env.APPLE_APP,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": String(Math.floor(notification.expiresAt / 1000)),
        "apns-collapse-id": notification.id,
      },
      body: JSON.stringify(payloadOf(notification)),
      signal: AbortSignal.timeout(10_000),
    });

    if (response.ok) {
      return "sent";
    }
    const { reason } = Option.getOrElse(
      Schema.decodeUnknownOption(Refusal)(await response.text()),
      () => ({ reason: "" }),
    );
    const meaning = meaningOf(response.status, reason);

    if (meaning === "refused" || meaning === "unavailable") {
      console.error("Apple refused a notification", { status: response.status, reason });
    }
    return meaning;
  } catch {
    console.error("Apple couldn't be reached");

    return "unavailable";
  }
};
