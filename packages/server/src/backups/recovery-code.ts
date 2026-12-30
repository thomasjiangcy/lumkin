import { createHash } from "node:crypto";

import { Data, Effect, Redacted, Schema } from "effect";

import type { Keys } from "./keys.ts";

export class NotARecoveryCode extends Data.TaggedError("NotARecoveryCode") {}

const start = "lumkin-recovery-";
const checkLength = 6;

const Contents = Schema.fromJsonString(
  Schema.Tuple([
    Schema.Literal(1),
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.String,
    Schema.String,
  ]),
);

const checkOf = (text: string) =>
  createHash("sha256").update(text).digest("base64url").slice(0, checkLength);

export const recoveryCode = ({ bucket, password }: Keys) => {
  const contents = Buffer.from(
    JSON.stringify([
      1,
      bucket.url,
      bucket.name,
      bucket.region,
      bucket.keyId,
      Redacted.value(bucket.key),
      Redacted.value(password),
    ]),
  ).toString("base64url");

  return Redacted.make(`${start}${contents}${checkOf(contents)}`);
};

export const readRecoveryCode = Effect.fnUntraced(function* (code: Redacted.Redacted<string>) {
  const text = Redacted.value(code).replaceAll(/\s/g, "");
  const contents = text.slice(start.length, -checkLength);

  if (!text.startsWith(start) || checkOf(contents) !== text.slice(-checkLength)) {
    return yield* new NotARecoveryCode();
  }
  const [, url, name, region, keyId, key, password] = yield* Schema.decodeEffect(Contents)(
    Buffer.from(contents, "base64url").toString("utf8"),
  ).pipe(Effect.mapError(() => new NotARecoveryCode()));

  return {
    bucket: { url, name, region, keyId, key: Redacted.make(key) },
    password: Redacted.make(password),
  } satisfies Keys;
});
