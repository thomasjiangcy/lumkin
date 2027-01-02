import { Schema } from "effect";

const matching = (pattern: RegExp) => Schema.String.check(Schema.isPattern(pattern));

const sealedByRelay = matching(/^[a-z0-9]{1,16}\.[A-Za-z0-9_-]{38,600}$/);

export const RelayChallenge = Schema.Struct({ challenge: sealedByRelay });

export const RelayRegistration = Schema.Struct({
  token: matching(/^[0-9a-f]{64,200}$/),
  challenge: sealedByRelay,
  key: matching(/^[A-Za-z0-9+/]{43}=$/),
  proof: matching(/^[A-Za-z0-9+/]{1,20000}={0,2}$/),
});

export const RelayRegistered = Schema.Struct({ address: sealedByRelay });

export const RelayNotification = Schema.Struct({
  address: sealedByRelay,
  id: matching(/^[A-Za-z0-9_-]{1,64}$/),
  expiresAt: Schema.Int.check(Schema.isGreaterThan(0)),
  urgent: Schema.Boolean,
  sealed: matching(/^[A-Za-z0-9+/]{1,3898}={0,2}$/),
});

export const RelayRefusal = Schema.Struct({
  reason: Schema.Literals([
    "unreadable",
    "old-challenge",
    "not-genuine",
    "gone",
    "refused",
    "too-many",
    "unavailable",
  ]),
});
