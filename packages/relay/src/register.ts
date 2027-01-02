import { Option } from "effect";

import { type RelayChallenge, type RelayRegistered, RelayRegistration } from "@lumkin/api/relay.ts";
import { bodyOf, refusal } from "./answers.ts";
import { isGenuine } from "./app-attest.ts";
import { open, seal } from "./envelope.ts";
import type { Env } from "./env.ts";

const challengeLasts = 5 * 60 * 1000;

export const challenge = ({ SEALING_KEYS }: Env) =>
  Response.json({
    challenge: seal(SEALING_KEYS, "challenge", String(Date.now())),
  } satisfies typeof RelayChallenge.Type);

export const register = async (request: Request, env: Env) => {
  const from = request.headers.get("cf-connecting-ip") ?? "";

  if (!(await env.REGISTERING.limit({ key: from })).success) {
    return refusal("too-many");
  }
  const registration = await bodyOf(RelayRegistration, request);

  if (Option.isNone(registration)) {
    return refusal("unreadable");
  }
  const issuedAt = Number(open(env.SEALING_KEYS, "challenge", registration.value.challenge) ?? 0);

  if (issuedAt + challengeLasts <= Date.now()) {
    return refusal("old-challenge");
  }
  if (!isGenuine(env, registration.value)) {
    return refusal("not-genuine");
  }
  return Response.json({
    address: seal(env.SEALING_KEYS, "address", registration.value.token),
  } satisfies typeof RelayRegistered.Type);
};
