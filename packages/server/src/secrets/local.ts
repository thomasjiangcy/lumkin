import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { Effect, FileSystem, Layer, Option, Path, Redacted, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

import { dataDirectory } from "#database/database.ts";
import { SecretError, SecretStore } from "./store.ts";

const algorithm = "aes-256-gcm";
const keyBytes = 32;
// GCM's usual nonce size. A new random one for every value written.
const nonceBytes = 12;

const Sealed = Schema.Struct({
  nonce: Schema.Uint8Array,
  ciphertext: Schema.Uint8Array,
  tag: Schema.Uint8Array,
});

const failure = (message: string) => (cause: unknown) => new SecretError({ message, cause });

/**
 * The key in `file`, made the first time, readable only by the user Lumkin runs as. It's kept out
 * of the database, so a copy of the database alone reveals nothing. Losing it loses every secret.
 */
const readOrMakeKey = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const made = randomBytes(keyBytes).toString("base64url");

  // Only if there is none, so two starts at once can't each make their own.
  yield* fs.writeFileString(file, `${made}\n`, { flag: "wx", mode: 0o600 }).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "AlreadyExists",
      () => Effect.void,
    ),
    Effect.mapError(failure(`Couldn't make the secret key at ${file}`)),
  );

  const key = Buffer.from(
    (yield* fs
      .readFileString(file)
      .pipe(Effect.mapError(failure(`Couldn't read the secret key at ${file}`)))).trim(),
    "base64url",
  );

  if (key.length !== keyBytes) {
    return yield* new SecretError({ message: `The secret key at ${file} isn't a valid key` });
  }

  return key;
});

/**
 * In Lumkin's database, each value encrypted with AES-256-GCM under the key in `keyFile`. The
 * name is bound to its value, so a value moved to another name can't be read.
 */
export const local = Effect.fn("secrets.local")(function* (keyFile: string) {
  const sql = yield* SqlClient.SqlClient;
  const key = yield* readOrMakeKey(keyFile);

  const seal = (name: string, value: string) => {
    const nonce = randomBytes(nonceBytes);
    const cipher = createCipheriv(algorithm, key, nonce).setAAD(Buffer.from(name));
    const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);

    return { nonce, ciphertext, tag: cipher.getAuthTag() };
  };

  const open = (name: string, { nonce, ciphertext, tag }: typeof Sealed.Type) =>
    Effect.try({
      try: () => {
        const decipher = createDecipheriv(algorithm, key, nonce)
          .setAAD(Buffer.from(name))
          .setAuthTag(tag);

        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
      },
      // Without the cause, which says nothing useful and might one day say more than it should.
      catch: () =>
        new SecretError({
          message: `The secret "${name}" can't be read with this key, so it may have been made with another`,
        }),
    });

  const find = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Sealed,
    execute: (name) => sql`select nonce, ciphertext, tag from secrets where name = ${name}`,
  });

  const get = (name: string) =>
    find(name).pipe(
      Effect.mapError(failure(`Couldn't look up the secret "${name}"`)),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.succeedNone,
          onSome: (sealed) =>
            Effect.map(open(name, sealed), (value) => Option.some(Redacted.make(value))),
        }),
      ),
    );

  const set = (name: string, value: Redacted.Redacted<string>) =>
    Effect.suspend(
      () =>
        sql`insert or replace into secrets ${sql.insert({ name, ...seal(name, Redacted.value(value)) })}`,
    ).pipe(Effect.asVoid, Effect.mapError(failure(`Couldn't keep the secret "${name}"`)));

  const remove = (name: string) =>
    sql`delete from secrets where name = ${name}`.pipe(
      Effect.asVoid,
      Effect.mapError(failure(`Couldn't remove the secret "${name}"`)),
    );

  const names = sql<{ readonly name: string }>`select name from secrets order by name`.pipe(
    Effect.map((rows) => rows.map(({ name }) => name)),
    Effect.mapError(failure("Couldn't list the secrets")),
  );

  return SecretStore.of({ get, set, remove, names });
});

export const layerAt = (keyFile: string) => Layer.effect(SecretStore, local(keyFile));

/** With the key in `secret.key` under the data directory, beside the database rather than in it. */
export const layer = Effect.gen(function* () {
  const path = yield* Path.Path;

  return layerAt(path.join(yield* dataDirectory, "secret.key"));
}).pipe(Layer.unwrap, Layer.provide([NodeFileSystem.layer, NodePath.layer]));
