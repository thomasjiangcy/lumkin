import type { Migration } from "#database/migrator.ts";

export const drawings: Migration = {
  name: "0034_drawings",
  statements: [
    `create table drawings (
      seq integer primary key,
      name text not null,
      place text not null
        check (place in ('behind', 'markings', 'neck', 'head', 'eyes', 'beside')),
      svg text not null,
      created_at integer not null,
      unique (place, svg)
    ) strict`,
    `alter table appearances add column wearing text not null default '[]'
      check (json_valid(wearing))`,
    `alter table appearances add column worn text check (json_valid(worn))`,
  ],
};
