import { DurableObject } from "cloudflare:workers";
import { sign } from "node:crypto";

import type { Env } from "./env.ts";

const lasts = 50 * 60 * 1000;

interface Signed {
  readonly value: string;
  readonly keyId: string;
  readonly until: number;
}

const encoded = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");

const signed = ({ APPLE_KEY, APPLE_KEY_ID, APPLE_TEAM }: Env, now: number): Signed => {
  const claims = `${encoded({ alg: "ES256", kid: APPLE_KEY_ID })}.${encoded({ iss: APPLE_TEAM, iat: Math.floor(now / 1000) })}`;
  const signature = sign("sha256", Buffer.from(claims), {
    key: APPLE_KEY,
    dsaEncoding: "ieee-p1363",
  });

  return {
    value: `${claims}.${signature.toString("base64url")}`,
    keyId: APPLE_KEY_ID,
    until: now + lasts,
  };
};

export class AppleToken extends DurableObject<Env> {
  async current(): Promise<Signed> {
    const now = Date.now();
    const kept = await this.ctx.storage.get<Signed>("signed");

    if (kept !== undefined && kept.keyId === this.env.APPLE_KEY_ID && kept.until > now) {
      return kept;
    }
    const next = signed(this.env, now);

    await this.ctx.storage.put("signed", next);

    return next;
  }
}
