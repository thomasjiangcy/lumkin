import type { Migration } from "#database/migrator.ts";

export const ownAutomations: Migration = {
  name: "0006_own_automations",
  statements: [
    `alter table automations add column made_by text not null default 'owner' check (
      made_by = 'owner' or (made_by = 'lumkin' and read_only = 1)
    )`,
    `create trigger automations_keep_their_maker before update of made_by on automations begin
      select raise(abort, 'who made an automation never changes');
    end`,
    `create table planned_threads (
      thread_id text primary key references threads (id),
      up_to integer not null
    ) strict`,
    `insert into planned_threads (thread_id, up_to)
      select thread_id, max(seq) from events group by thread_id`,
  ],
};
