import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync } from "node:fs";
import { backup, type DatabaseSync } from "node:sqlite";

import { mostPages, nookTables, openData, ranMigrations } from "./data.ts";

export const copy = async (from: string, to: string) => {
  const partial = `${to}.partial`;

  rmSync(partial, { force: true });
  if (existsSync(from)) {
    using source = openData(from);
    await backup(source, partial, { rate: mostPages });
  } else {
    openData(partial).close();
  }
  const written = openSync(partial, "r+");
  fsyncSync(written);
  closeSync(written);
  renameSync(partial, to);

  return ranMigrations(to);
};

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

const columnsIn = (database: DatabaseSync, schema: string, table: string) =>
  database
    .prepare("select name, pk, dflt_value as preset from pragma_table_info(?, ?)")
    .all(table, schema)
    .map(({ name, pk, preset }) => ({
      name: quoted(String(name)),
      key: Number(pk) > 0,
      preset: preset === null ? "null" : `(${String(preset)})`,
    }));

export const compare = (earlier: string, now: string) => {
  using database = openData(now, true);
  database.prepare("attach database ? as earlier").run(earlier);

  const count = (sql: string) => Number(database.prepare(sql).get()?.["rows"]);
  const named = (schema: string) => new Set(nookTables(database, schema).map(({ name }) => name));
  const [here, before] = [named("main"), named("earlier")];

  return [...new Set([...here, ...before])].toSorted().map((name) => {
    const table = quoted(name);

    if (!here.has(name) || !before.has(name)) {
      const rows = count(
        `select count(*) as rows from ${here.has(name) ? "main" : "earlier"}.${table}`,
      );

      return {
        table: name,
        added: here.has(name) ? rows : 0,
        changed: 0,
        removed: here.has(name) ? 0 : rows,
      };
    }
    const old = new Set(columnsIn(database, "earlier", name).map((column) => column.name));
    const columns = columnsIn(database, "main", name);
    const keys = columns.filter(({ key }) => key).map((column) => column.name);
    const same = (keys.length === 0 ? ["rowid"] : keys)
      .map((key) => `n.${key} is e.${key}`)
      .join(" and ");
    const differs = columns
      .map((column) =>
        old.has(column.name)
          ? `n.${column.name} is not e.${column.name}`
          : `n.${column.name} is not ${column.preset}`,
      )
      .join(" or ");
    const missing = (from: string, other: string) =>
      count(
        `select count(*) as rows from ${from} where not exists (select 1 from ${other} where ${same})`,
      );

    return {
      table: name,
      added: missing(`main.${table} n`, `earlier.${table} e`),
      changed: count(
        `select count(*) as rows from main.${table} n join earlier.${table} e on ${same}
         where ${differs}`,
      ),
      removed: missing(`earlier.${table} e`, `main.${table} n`),
    };
  });
};
