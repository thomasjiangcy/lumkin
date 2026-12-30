import type { Migration } from "#database/migrator.ts";

export const ownMessages: Migration = {
  name: "0024_own_messages",
  statements: [
    `create table own_messages (
      seq integer primary key autoincrement,
      thread_id text not null references threads (id),
      text text not null,
      event_id text unique references events (id),
      created_at integer not null
    ) strict`,
    `create index own_messages_waiting on own_messages (thread_id) where event_id is null`,
  ],
};
