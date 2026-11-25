import { createHash } from "node:crypto";

import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { Clock, Data, Effect, FileSystem, Path, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

/** Never change a migration after it has been released. Add another one. */
export interface Migration {
  readonly name: string;
  /** One statement each, because the client ignores everything after the first. */
  readonly statements: ReadonlyArray<string>;
}

export class MigrationError extends Data.TaggedError("MigrationError")<{
  readonly message: string;
}> {}

const Applied = Schema.Struct({ id: Schema.Int, name: Schema.String, hash: Schema.String });

const hashOf = (migration: Migration) =>
  createHash("sha256").update(JSON.stringify(migration.statements)).digest("hex");

/** The applied migrations must be the first ones in the list, unchanged. */
const countApplied = Effect.fnUntraced(function* (migrations: ReadonlyArray<Migration>) {
  const sql = yield* SqlClient.SqlClient;
  const findApplied = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Applied,
    execute: () => sql`select id, name, hash from migration order by id`,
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

const apply = Effect.fn("database.migration")(function* (migration: Migration, id: number) {
  const sql = yield* SqlClient.SqlClient;

  yield* Effect.annotateCurrentSpan({ migration: migration.name });

  for (const statement of migration.statements) {
    yield* sql.unsafe(statement);
  }

  const broken = yield* sql`pragma foreign_key_check`;

  if (broken.length > 0) {
    return yield* new MigrationError({
      message: `Migration "${migration.name}" leaves ${broken.length} rows pointing at nothing.`,
    });
  }

  yield* sql`insert into migration ${sql.insert({
    id,
    name: migration.name,
    hash: hashOf(migration),
    applied_at: yield* Clock.currentTimeMillis,
  })}`;
});

// Checks again inside each transaction, in case another process is also migrating.
const applyNext = Effect.fnUntraced(function* (migrations: ReadonlyArray<Migration>) {
  const applied = yield* countApplied(migrations);
  const next = migrations[applied];

  if (next !== undefined) {
    yield* apply(next, applied + 1);
  }

  return next;
});

const applyAll = Effect.fnUntraced(function* (migrations: ReadonlyArray<Migration>) {
  const sql = yield* SqlClient.SqlClient;

  while (true) {
    const migration = yield* sql.withTransaction(applyNext(migrations));

    if (migration === undefined) {
      return;
    }

    yield* Effect.logInfo("Applied migration").pipe(
      Effect.annotateLogs("migration", migration.name),
    );
  }
});

const backUp = Effect.fn("database.backup")(function* (directory: string, next: Migration) {
  const client = yield* SqliteClient.SqliteClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const now = yield* Clock.currentTimeMillis;

  yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });

  // Named last, so that a file with the final name is always complete.
  const file = path.join(directory, `${now}-before-${next.name}.db`);
  const partial = `${file}.${process.pid}.partial`;
  yield* client.backup(partial);
  yield* fs.rename(partial, file);
});

export const migrate = Effect.fn("database.migrate")(function* (
  migrations: ReadonlyArray<Migration>,
  backups: string,
) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    create table if not exists migration (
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

  if (applied > 0) {
    yield* backUp(backups, next);
  }

  // Rebuilding a table needs these off, and they cannot be turned off inside a transaction.
  yield* Effect.acquireUseRelease(
    sql`pragma foreign_keys = off`,
    () => applyAll(migrations),
    () => Effect.orDie(sql`pragma foreign_keys = on`),
  );
});
