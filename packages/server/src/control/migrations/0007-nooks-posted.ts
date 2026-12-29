import type { Migration } from "#database/migrator.ts";

export const nooksPosted: Migration = {
  name: "0007_nooks_posted",
  statements: [
    "alter table nook_groups add column posted_at integer",
    "update nook_groups set posted_at = created_at",
  ],
};
