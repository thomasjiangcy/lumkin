import type { Migration } from "#database/migrator.ts";

export const queue: Migration = {
  name: "0003_queue",
  statements: [
    // Without autoincrement, the id of a taken input could be used again.
    `create table queue (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      data text not null,
      created_at integer not null
    ) strict`,
    "create index queue_by_thread on queue (thread_id, id)",
  ],
};
