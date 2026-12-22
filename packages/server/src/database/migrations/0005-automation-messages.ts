import type { Migration } from "#database/migrator.ts";

export const automationMessages: Migration = {
  name: "0005_automation_messages",
  statements: [
    `create table new_automations (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      name text not null,
      instructions text not null,
      trigger text not null,
      enabled_at integer,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null
    ) strict`,
    `insert into new_automations
      select id, (select id from threads where main = 1), substr(instructions, 1, 40),
        instructions, trigger,
        enabled_at, deleted_at, created_at, changed_at
      from automations`,
    "drop table automations",
    "alter table new_automations rename to automations",
    "create index automations_by_thread on automations (thread_id)",
    `create trigger deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end`,
    `create trigger automations_never_move before update of thread_id on automations begin
      select raise(abort, 'the thread an automation belongs to never changes');
    end`,
    `create trigger automations_are_kept before delete on automations begin
      select raise(abort, 'automations are never removed');
    end`,
    `create table automation_messages (
      id integer primary key autoincrement,
      run_id integer not null references automation_runs (id),
      tool_call_id text not null,
      text text not null,
      event_id integer unique references events (id),
      created_at integer not null,
      unique (run_id, tool_call_id)
    ) strict`,
    `create index automation_messages_waiting on automation_messages (run_id)
      where event_id is null`,
  ],
};
