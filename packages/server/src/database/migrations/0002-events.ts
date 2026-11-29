import type { Migration } from "#database/migrator.ts";

export const events: Migration = {
  name: "0002_events",
  statements: [
    `create table events (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "create index events_by_thread on events (thread_id, id)",
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `create trigger events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end`,
  ],
};
