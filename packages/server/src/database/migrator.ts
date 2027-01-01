import { createHash } from "node:crypto";

import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Clock, Data, Effect, FileSystem, Path, Schema } from "effect";
import { SqlClient, type SqlError, SqlSchema } from "effect/sql";

export interface Migration<R = never> {
  readonly name: string;
  readonly copyFirst?: Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient | R>;
  readonly statements: ReadonlyArray<string>;
}

export class MigrationError extends Data.TaggedError("MigrationError")<{
  readonly message: string;
}> {}

const Applied = Schema.Struct({ id: Schema.Int, name: Schema.String, hash: Schema.String });

export const hashOf = (migration: Migration<unknown>) =>
  createHash("sha256").update(JSON.stringify(migration.statements)).digest("hex");

export const countApplied = Effect.fnUntraced(function* (
  migrations: ReadonlyArray<Migration<unknown>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const findApplied = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Applied,
    execute: () => sql`select id, name, hash from migrations order by id`,
  });
  const applied = yield* findApplied(undefined);

  for (const [index, row] of applied.entries()) {
    const migration = migrations[index];

    if (migration === undefined) {
      return yield* new MigrationError({
        message: `The database is newer than this version of Lumkin: it has "${row.name}".`,
      });
    }

    if (row.id !== index + 1 || row.name !== migration.name) {
      return yield* new MigrationError({
        message: `Expected migration ${index + 1} to be "${migration.name}", but "${row.name}" was applied.`,
      });
    }

    if (row.hash !== hashOf(migration)) {
      return yield* new MigrationError({
        message: `Migration "${row.name}" has changed since it was applied.`,
      });
    }
  }

  return applied.length;
});

const apply = Effect.fn("database.migration")(function* <R>(migration: Migration<R>, id: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* Effect.annotateCurrentSpan({ migration: migration.name });

  yield* migration.copyFirst ?? Effect.void;
  for (const statement of migration.statements) {
    yield* sql.unsafe(statement);
  }

  const broken = yield* sql`pragma foreign_key_check`;

  if (broken.length > 0) {
    return yield* new MigrationError({
      message: `Migration "${migration.name}" leaves ${broken.length} rows pointing at nothing.`,
    });
  }

  yield* sql`insert into migrations ${sql.insert({
    id,
    name: migration.name,
    hash: hashOf(migration),
    applied_at: yield* Clock.currentTimeMillis,
  })}`;
});

const applyPending = Effect.fnUntraced(function* <R>(migrations: ReadonlyArray<Migration<R>>) {
  const applied = yield* countApplied(migrations);
  const pending = migrations.slice(applied);

  for (const [index, migration] of pending.entries()) {
    yield* apply(migration, applied + index + 1);
  }

  return pending.map(({ name }) => name);
});

const backUp = Effect.fn("database.backup")(function* (
  directory: string,
  next: Migration<unknown>,
) {
  const client = yield* SqliteClient.SqliteClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const now = yield* Clock.currentTimeMillis;

  yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

  const file = path.join(directory, `${now}-before-${next.name}.db`);
  const partial = `${file}.${process.pid}.partial`;
  yield* client.backup(partial);
  yield* fs.rename(partial, file);
});

export const migrate = Effect.fn("database.migrate")(function* <R>(
  migrations: ReadonlyArray<Migration<R>>,
  backups: string | null,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    create table if not exists migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict
  `;

  const applied = yield* countApplied(migrations);
  const next = migrations[applied];

  if (next === undefined) {
    return;
  }

  if (applied > 0 && backups !== null) {
    yield* backUp(backups, next);
  }

  const names = yield* Effect.acquireUseRelease(
    sql`pragma foreign_keys = off`,
    () => sql.withTransaction(applyPending(migrations)),
    () => Effect.orDie(sql`pragma foreign_keys = on`),
  );

  yield* Effect.logInfo("Applied migrations").pipe(Effect.annotateLogs("migrations", names));
});
