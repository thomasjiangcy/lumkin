import { constants, type DatabaseSync } from "node:sqlite";

import { migrationsTable, type Migrations, mostPages, nookTables, openData } from "./data.ts";
import { Refused } from "./refused.ts";

const migrationName = /^migrations\/(\d{4}\.sql)$/;

export const isMigration = (path: string) => migrationName.test(path);

export const migrationsIn = (files: Readonly<Record<string, string>>): Migrations =>
  Object.entries(files)
    .flatMap(([path, sql]) => {
      const name = migrationName.exec(path)?.[1];

      return name === undefined ? [] : [{ name, sql }];
    })
    .toSorted((one, other) => one.name.localeCompare(other.name));

export const startsWith = (migrations: Migrations, first: Migrations) =>
  first.every(({ name, sql }, index) => {
    const same = migrations[index];

    return same?.name === name && same.sql === sql;
  });

export const withRan = (files: Readonly<Record<string, string>>, ran: Migrations) => {
  const own = migrationsIn(files);

  return startsWith(ran, own)
    ? {
        ...files,
        ...Object.fromEntries(ran.map(({ name, sql }) => [`migrations/${name}`, sql])),
      }
    : files;
};

export const problemsWithRan = (files: Readonly<Record<string, string>>, ran: Migrations) =>
  ran.flatMap(({ name, sql }) =>
    files[`migrations/${name}`] === sql
      ? []
      : [
          `migrations/${name} already ran on its data, so it can't change. Put it back as it was and add a new file. It was:\n${sql}`,
        ],
  );

const never = new Set<number>([
  constants.SQLITE_ATTACH,
  constants.SQLITE_DETACH,
  constants.SQLITE_TRANSACTION,
  constants.SQLITE_SAVEPOINT,
  constants.SQLITE_DROP_TABLE,
  constants.SQLITE_DROP_INDEX,
  constants.SQLITE_CREATE_TRIGGER,
  constants.SQLITE_CREATE_VTABLE,
  constants.SQLITE_CREATE_VIEW,
  constants.SQLITE_CREATE_TEMP_INDEX,
  constants.SQLITE_CREATE_TEMP_TABLE,
  constants.SQLITE_CREATE_TEMP_TRIGGER,
  constants.SQLITE_CREATE_TEMP_VIEW,
  constants.SQLITE_DROP_TRIGGER,
  constants.SQLITE_DROP_TEMP_TRIGGER,
]);

const changesWhatIsThere = new Set([
  "sqlite_drop_column",
  "sqlite_rename_column",
  "sqlite_rename_table",
  "load_extension",
]);

const onlyAdds = (action: number, first: string | null, second: string | null) => {
  const refused =
    never.has(action) ||
    first === migrationsTable ||
    second === migrationsTable ||
    (action === constants.SQLITE_PRAGMA && first !== "quick_check") ||
    (action === constants.SQLITE_FUNCTION && changesWhatIsThere.has(second ?? "")) ||
    (action === constants.SQLITE_DELETE && !(first ?? "").startsWith("sqlite_"));

  return refused ? constants.SQLITE_DENY : constants.SQLITE_OK;
};

const inName = (name: string) => `"${name.replaceAll('"', '""')}"`;

const guard = (database: DatabaseSync) => {
  const tables = nookTables(database).map(({ name }) => name);

  database.exec("pragma recursive_triggers = on");
  for (const [index, table] of tables.entries()) {
    const loses = database
      .prepare("select name from pragma_table_info(?)")
      .all(table)
      .map(({ name }) => inName(String(name)))
      .map((column) => `(old.${column} is not null and new.${column} is not old.${column})`);
    const refuse = `begin select raise(abort, 'not authorized'); end`;

    database.exec(`
      create temp trigger "keep rows ${index}" before delete on main.${inName(table)} ${refuse};
      create temp trigger "keep values ${index}" before update on main.${inName(table)}
      when ${loses.join(" or ")} ${refuse};
    `);
  }
};

const uniqueIndex = /create\s+unique\s+index[^;]*?\son\s+["`[]?(\w+)/gi;

export const migrate = (file: string, migrations: Migrations) => {
  using database = openData(file);
  const before = new Set(nookTables(database).map(({ name }) => name.toLowerCase()));

  database.exec(`pragma max_page_count = ${mostPages}`);
  guard(database);
  database.exec("begin immediate");
  database.exec(
    `create table if not exists ${migrationsTable} (name text primary key, sql text not null) strict`,
  );
  for (const { name, sql } of migrations) {
    for (const [, table = ""] of sql.matchAll(uniqueIndex)) {
      if (before.has(table.toLowerCase())) {
        throw new Refused(
          `migrations/${name}: a unique index can't go on ${table}, as it's already in use and may hold duplicates.`,
        );
      }
    }
    database.setAuthorizer(onlyAdds);
    try {
      database.exec(sql);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const why = message.includes("not authorized")
        ? "Migrations can only add tables, columns, indexes and rows, or fill in values that are empty."
        : message;

      throw new Refused(`migrations/${name}: ${why}`);
    } finally {
      database.setAuthorizer(null);
    }
  }
  if (!database.isTransaction) {
    throw new Refused("A migration can't end the transaction.");
  }
  const keep = database.prepare(`insert into ${migrationsTable} (name, sql) values (?, ?)`);

  for (const { name, sql } of migrations) {
    keep.run(name, sql);
  }
  database.exec("commit");
};
