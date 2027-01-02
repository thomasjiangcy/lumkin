import { createHash } from "node:crypto";

import { Option } from "effect";

import { RelayNotification } from "@lumkin/api/relay.ts";
import { bodyOf, refusal } from "./answers.ts";
import { deliver } from "./apple.ts";
import { open } from "./envelope.ts";
import type { Env } from "./env.ts";

export const send = async (request: Request, env: Env) => {
  const notification = await bodyOf(RelayNotification, request);

  if (Option.isNone(notification)) {
    return refusal("unreadable");
  }
  const token = open(env.SEALING_KEYS, "address", notification.value.address);

  if (token === undefined) {
    return refusal("gone");
  }
  const phone = createHash("sha256").update(token).digest("hex");

  if (!(await env.SENDING.limit({ key: phone })).success) {
    return refusal("too-many");
  }
  const delivery = await deliver(env, token, notification.value);

  return delivery === "sent" ? new Response(null, { status: 204 }) : refusal(delivery);
};
