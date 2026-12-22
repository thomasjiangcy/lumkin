import type { Migration } from "#database/migrator.ts";

export const owner: Migration = {
  name: "0002_owner",
  statements: ["insert into members (owner, created_at) select 1, max(applied_at) from migrations"],
};
