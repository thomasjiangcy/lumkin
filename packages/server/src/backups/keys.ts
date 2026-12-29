import { Clock, Effect, Option, Redacted, Schema } from "effect";

import { SavedBucket } from "#files/s3.ts";
import { SecretStore } from "#secrets/store.ts";

export const Keys = Schema.Struct({
  bucket: SavedBucket,
  password: Schema.RedactedFromValue(Schema.String),
});

export type Keys = typeof Keys.Type;

const SavedKeys = Schema.Struct({ ...Keys.fields, since: Schema.Int, on: Schema.Boolean });

export type SavedKeys = typeof SavedKeys.Type;

const Saved = Schema.fromJsonString(SavedKeys);

const secret = "backup";

export const savedKeys = Effect.gen(function* () {
  const { get } = yield* SecretStore;

  return yield* Option.match(yield* get(secret), {
    onNone: () => Effect.succeedNone,
    onSome: (text) => Effect.asSome(Schema.decodeEffect(Saved)(Redacted.value(text))),
  });
}).pipe(Effect.orDie);

export const saveKeys = Effect.fn("backups.saveKeys")(function* (keys: SavedKeys) {
  const { set } = yield* SecretStore;

  yield* set(secret, Redacted.make(yield* Schema.encodeEffect(Saved)(keys)));
}, Effect.orDie);

export const startingNow = (keys: Keys) =>
  Effect.map(Clock.currentTimeMillis, (since): SavedKeys => ({ ...keys, since, on: true }));
