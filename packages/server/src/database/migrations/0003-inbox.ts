import type { Migration } from "#database/migrator.ts";

export const inbox: Migration = {
  name: "0003_inbox",
  statements: [
    // Without autoincrement, the id of a taken input could be used again.
    `create table inbox (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict`,
    "create index inbox_by_thread on inbox (thread_id, id)",
  ],
};
