import type { Migration } from "#database/migrator.ts";
import { uuidInSql } from "#database/uuid.ts";

export const operator: Migration = {
  name: "0002_operator",
  statements: [
    `insert into members (id, operator, created_at)
      select ${uuidInSql}, 1, max(applied_at) from migrations`,
  ],
};
