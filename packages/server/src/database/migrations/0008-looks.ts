import type { Migration } from "#database/migrator.ts";

export const looks: Migration = {
  name: "0008_looks",
  statements: [
    "drop trigger deleted_automations_never_change",
    `update automations set trigger = '{"kind":"looks"}'
      where json_extract(trigger, '$.kind') = 'arrivals'`,
    `create trigger deleted_automations_never_change before update on automations
      when old.deleted_at is not null begin
      select raise(abort, 'a deleted automation never changes');
    end`,
  ],
};
