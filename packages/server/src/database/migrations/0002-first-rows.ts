import type { Migration } from "#database/migrator.ts";
import { uuidInSql } from "#database/uuid.ts";

export const firstRows: Migration = {
  name: "0002_first_rows",
  statements: [
    `insert into threads (id, main, created_at)
      select ${uuidInSql}, 1, max(applied_at) from migrations`,
    `insert into people (id, owner, created_at)
      select ${uuidInSql}, 1, max(applied_at) from migrations`,
    `insert into calendars (id, name, main, created_at)
      select ${uuidInSql}, 'Personal', 1, max(applied_at) from migrations`,
  ],
};
