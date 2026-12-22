import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { Clock, Context, Duration, Effect, Layer, Ref } from "effect";

export const challengeLasts = Duration.minutes(5);

const nonceLength = 16;
const signedLength = nonceLength + 8;
const signatureLength = 32;

export class Challenges extends Context.Service<
  Challenges,
  {
    readonly issue: Effect.Effect<Uint8Array<ArrayBuffer>>;
    readonly take: (challenge: string) => Effect.Effect<boolean>;
  }
>()("lumkin/login/Challenges") {
  static readonly layerMemory = Layer.effect(
    Challenges,
    Effect.gen(function* () {
      const key = randomBytes(32);
      const used = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
      const signatureOf = (signed: Uint8Array) => createHmac("sha256", key).update(signed).digest();

      return {
        issue: Effect.map(Clock.currentTimeMillis, (now) => {
          const signed = Buffer.alloc(signedLength);

          randomBytes(nonceLength).copy(signed);
          signed.writeDoubleBE(now + Duration.toMillis(challengeLasts), nonceLength);

          return new Uint8Array(Buffer.concat([signed, signatureOf(signed)]));
        }),
        take: Effect.fnUntraced(function* (challenge) {
          const now = yield* Clock.currentTimeMillis;
          const bytes = Buffer.from(challenge, "base64url");

          if (bytes.length !== signedLength + signatureLength) {
            return false;
          }

          const signed = bytes.subarray(0, signedLength);
          const expiresAt = signed.readDoubleBE(nonceLength);

          if (
            !timingSafeEqual(signatureOf(signed), bytes.subarray(signedLength)) ||
            expiresAt <= now
          ) {
            return false;
          }

          return yield* Ref.modify(used, (previous) => [
            !previous.has(challenge),
            new Map([...previous].filter(([, until]) => until > now)).set(challenge, expiresAt),
          ]);
        }),
      };
    }),
  );
}
