import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync } from "node:fs";
import { backup, DatabaseSync } from "node:sqlite";

import { versionOfData } from "./migrating.ts";

const pagesAtOnce = 10_000;

export const copy = async (from: string, to: string) => {
  const partial = `${to}.partial`;

  rmSync(partial, { force: true });
  if (existsSync(from)) {
    using source = new DatabaseSync(from);
    await backup(source, partial, { rate: pagesAtOnce });
  } else {
    new DatabaseSync(partial).close();
  }
  const written = openSync(partial, "r+");
  fsyncSync(written);
  closeSync(written);
  renameSync(partial, to);

  return versionOfData(to);
};

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

const rowsIn = (file: string) => {
  using database = new DatabaseSync(file, { readOnly: true });

  return new Map(
    database
      .prepare(
        `select name from sqlite_schema
         where type = 'table' and name not like 'sqlite~_%' escape '~' order by name`,
      )
      .all()
      .map(({ name }) => {
        const table = String(name);
        const row = database.prepare(`select count(*) as rows from ${quoted(table)}`).get();

        return [table, Number(row?.["rows"])];
      }),
  );
};

export const compare = (earlier: string, now: string) => {
  const before = rowsIn(earlier);

  return [...rowsIn(now)].map(([table, rows]) => ({
    table,
    now: rows,
    before: before.get(table) ?? 0,
  }));
};
