import type { Migration } from "#database/migrator.ts";

export const whoAsked: Migration = {
  name: "0026_who_asked",
  statements: [
    `alter table automations add column asked_by text references people (id)`,
    "drop trigger deleted_automations_never_change",
    `update automations set asked_by = (select id from people where owner = 1)
      where made_by = 'owner'`,
    `create trigger deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end`,
    `create index automations_by_who_asked on automations (asked_by)`,
    `create trigger automations_keep_who_asked before update of asked_by on automations begin
      select raise(abort, 'who asked for an automation never changes');
    end`,
  ],
};
