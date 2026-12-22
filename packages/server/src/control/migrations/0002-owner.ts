import type { Migration } from "#database/migrator.ts";
import { uuidInSql } from "#database/uuid.ts";

export const owner: Migration = {
  name: "0002_owner",
  statements: [
    `insert into members (id, owner, created_at)
      select ${uuidInSql}, 1, max(applied_at) from migrations`,
  ],
};
