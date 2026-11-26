import type { Migration } from "#database/migrator.ts";

export const events: Migration = {
  name: "0001_events",
  statements: [
    `create table events (
      id integer primary key autoincrement,
      conversation_id integer not null,
      type text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "create index events_by_conversation on events (conversation_id, id)",
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `create trigger events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end`,
  ],
};
