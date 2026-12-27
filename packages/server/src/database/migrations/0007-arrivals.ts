import type { Migration } from "#database/migrator.ts";

export const arrivals: Migration = {
  name: "0007_arrivals",
  statements: [
    `create table arrivals (
      id text primary key,
      source text not null check (source in ('email', 'calendar')),
      account text not null,
      external_id text not null,
      sender text not null,
      title text not null,
      text text not null,
      arrived_at integer not null,
      sorted_as text check (sorted_as in ('noise', 'soon', 'later')),
      run_id text references automation_runs (id),
      created_at integer not null,
      unique (source, account, external_id, arrived_at)
    ) strict`,
    "create index arrivals_run on arrivals (run_id)",
    `create table email_checks (
      account text primary key,
      started_at integer not null,
      up_to integer not null
    ) strict`,
    "alter table calendar_events add column creator text",
  ],
};
