import { Clock, Effect, Option, Redacted, Schema } from "effect";

import { SavedBucket } from "#files/s3.ts";
import { SecretStore } from "#secrets/store.ts";

const Keys = Schema.Struct({
  bucket: SavedBucket,
  password: Schema.RedactedFromValue(Schema.String),
});

export type Keys = typeof Keys.Type;

const Saved = Schema.fromJsonString(Schema.Struct({ ...Keys.fields, since: Schema.Int }));

const secret = "backup";

export const savedKeys = Effect.gen(function* () {
  const { get } = yield* SecretStore;

  return yield* Option.match(yield* get(secret), {
    onNone: () => Effect.succeedNone,
    onSome: (text) => Effect.asSome(Schema.decodeEffect(Saved)(Redacted.value(text))),
  });
}).pipe(Effect.orDie);

export const saveKeys = Effect.fn("backups.saveKeys")(function* ({ bucket, password }: Keys) {
  const { set } = yield* SecretStore;
  const since = yield* Clock.currentTimeMillis;
  const text = yield* Schema.encodeEffect(Saved)({ bucket, password, since });

  yield* set(secret, Redacted.make(text));
}, Effect.orDie);
