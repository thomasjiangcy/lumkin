import type { Migration } from "#database/migrator.ts";

export const threads: Migration = {
  name: "0001_threads",
  statements: [
    // Only what is fixed when a thread starts. What happens in it is in its events.
    //
    // `main` is 1 on the main thread and nothing on any other. Being main is a mark on one thread,
    // not a kind of thread, so the others say nothing about what they are.
    `create table threads (
      id integer primary key autoincrement,
      main integer check (main = 1),
      created_at integer not null
    ) strict`,
    // Only one row can have it. Rows without it don't count against each other.
    "create unique index one_main_thread on threads (main)",
    `create trigger main_thread_never_changes before update of main on threads begin
      select raise(abort, 'which thread is main never changes');
    end`,
    `create trigger main_thread_is_kept before delete on threads when old.main = 1 begin
      select raise(abort, 'the main thread is never removed');
    end`,
  ],
};
