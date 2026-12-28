import { DatabaseSync } from "node:sqlite";

export type Migrations = ReadonlyArray<{ readonly name: string; readonly sql: string }>;

export const longestWait = 5000;

export const mostPages = Math.floor(500_000_000 / 4096);

export const openData = (file: string, readOnly = false) =>
  new DatabaseSync(file, { readOnly, timeout: longestWait });

export const migrationsTable = "lumkin_migrations";

export const nookTables = (database: DatabaseSync, schema = "main") =>
  database
    .prepare(
      `select name, strict from pragma_table_list
       where schema = ? and type = 'table' and name <> ? and name not like 'sqlite~_%' escape '~'
       order by name`,
    )
    .all(schema, migrationsTable)
    .map(({ name, strict }) => ({ name: String(name), strict: strict === 1 }));

export const ranMigrations = (file: string): Migrations => {
  using database = openData(file, true);
  const kept = database
    .prepare("select 1 from sqlite_schema where type = 'table' and name = ?")
    .get(migrationsTable);

  return kept === undefined
    ? []
    : database
        .prepare(`select name, sql from ${migrationsTable} order by name`)
        .all()
        .map(({ name, sql }) => ({ name: String(name), sql: String(sql) }));
};
