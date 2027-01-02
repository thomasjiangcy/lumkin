import type { Migration } from "#database/migrator.ts";

export const relayedDevices: Migration = {
  name: "0015_relayed_devices",
  statements: [
    `create table notified_devices (
      session_id text primary key,
      address text unique,
      token text unique,
      app text,
      team text,
      sandbox integer check (sandbox in (0, 1)),
      key text not null,
      missed_at integer,
      created_at integer not null,
      check (
        iif(
          address is null,
          token is not null and app is not null and team is not null and sandbox is not null,
          token is null and app is null and team is null and sandbox is null
        )
      )
    ) strict`,
    `insert into notified_devices (session_id, token, app, team, sandbox, key, created_at)
      select session_id, token, app, team, sandbox, key, created_at from push_devices`,
    "drop table push_devices",
    "alter table notified_devices rename to push_devices",
  ],
};
