import type { Migration } from "#database/migrator.ts";

export const files: Migration = {
  name: "0006_files",
  statements: [
    // What each file is, by the hash its contents are kept under, however it arrived.
    `create table files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict`,
  ],
};
