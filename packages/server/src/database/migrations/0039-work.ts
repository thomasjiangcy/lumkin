import type { Migration } from "#database/migrator.ts";

export const work: Migration = {
  name: "0039_work",
  statements: [
    `create table work_pieces (
      thread_id text primary key references threads (id),
      created_at integer not null
    ) strict`,
    `create table work_changes (
      seq integer primary key autoincrement,
      thread_id text not null references work_pieces (thread_id),
      kind text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    `create index work_changes_by_thread on work_changes (thread_id, seq)`,
  ],
};
