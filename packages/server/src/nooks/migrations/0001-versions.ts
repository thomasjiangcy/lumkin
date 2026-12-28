import type { Migration } from "#database/migrator.ts";

export const versions: Migration = {
  name: "0001_versions",
  statements: [
    `create table versions (
      seq integer primary key autoincrement,
      files text not null,
      program text not null,
      functions text not null,
      page text not null,
      summary text not null,
      thread_id text,
      call_id text,
      member_id text not null,
      finished integer not null default 0,
      live integer unique check (live = 1),
      created_at integer not null
    ) strict`,
    `create table failures (
      seq integer primary key autoincrement,
      version integer not null references versions (seq),
      function text not null,
      message text not null,
      created_at integer not null
    ) strict`,
    "create index failures_by_version on failures (version)",
    `create table writes (
      seq integer primary key autoincrement,
      member_id text not null,
      through text not null,
      function text not null,
      created_at integer not null
    ) strict`,
    "create table restoring (seq integer primary key check (seq = 1)) strict",
  ],
};
