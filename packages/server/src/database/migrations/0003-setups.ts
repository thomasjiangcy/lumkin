import type { Migration } from "#database/migrator.ts";

export const setups: Migration = {
  name: "0003_setups",
  statements: [
    `create table setups (
      id text primary key,
      hash text not null unique,
      version text not null,
      instructions text not null,
      tools text not null,
      effort text not null,
      time_zone text not null,
      created_at integer not null
    ) strict`,
    `create trigger setups_never_change before update on setups begin
      select raise(abort, 'setups never change');
    end`,
    `create trigger setups_are_kept before delete on setups begin
      select raise(abort, 'setups are never deleted');
    end`,
  ],
};
