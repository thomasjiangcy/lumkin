import { constants, DatabaseSync } from "node:sqlite";

import { Refused } from "./refused.ts";

export type Migrations = ReadonlyArray<{ readonly name: string; readonly sql: string }>;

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
    (action === constants.SQLITE_PRAGMA && first !== "quick_check") ||
    (action === constants.SQLITE_FUNCTION && changesWhatIsThere.has(second ?? "")) ||
    (action === constants.SQLITE_DELETE && !(first ?? "").startsWith("sqlite_"));

  return refused ? constants.SQLITE_DENY : constants.SQLITE_OK;
};

const uniqueIndex = /create\s+unique\s+index[^;]*?\son\s+["`[]?(\w+)/gi;

const ranSoFar = (database: DatabaseSync) =>
  Number(database.prepare("pragma user_version").get()?.["user_version"]);

export const migrate = (file: string, migrations: Migrations) => {
  using database = new DatabaseSync(file);
  const ran = ranSoFar(database);
  const before = new Set(
    database
      .prepare("select lower(name) as name from sqlite_schema where type = 'table'")
      .all()
      .map(({ name }) => name),
  );

  database.exec("begin immediate");
  for (const { name, sql } of migrations.slice(ran)) {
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
        ? "Migrations can only add tables, columns, indexes and rows, or fill in values."
        : message;

      throw new Refused(`migrations/${name}: ${why}`);
    } finally {
      database.setAuthorizer(null);
    }
  }
  if (!database.isTransaction) {
    throw new Refused("A migration can't end the transaction.");
  }
  database.exec(`pragma user_version = ${migrations.length}`);
  database.exec("commit");

  return migrations.slice(ran).map(({ name }) => name);
};
