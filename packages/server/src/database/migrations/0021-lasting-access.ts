import type { Migration } from "#database/migrator.ts";

export const lastingAccess: Migration = {
  name: "0021_lasting_access",
  statements: [
    `create table event_access (
      event_id text not null references calendar_events (id),
      thread_id text not null references threads (id),
      created_at integer not null,
      primary key (event_id, thread_id)
    ) strict`,
    `create index event_access_by_thread on event_access (thread_id)`,
    `alter table note_access add column with_changes integer not null default 0
      check (with_changes in (0, 1))`,
  ],
};
