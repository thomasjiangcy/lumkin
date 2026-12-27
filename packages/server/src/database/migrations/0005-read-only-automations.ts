import type { Migration } from "#database/migrator.ts";

export const readOnlyAutomations: Migration = {
  name: "0005_read_only_automations",
  statements: [
    `alter table automations add column read_only integer not null default 0
      check (read_only in (0, 1))`,
    `create trigger automations_stay_read_only before update of read_only on automations begin
      select raise(abort, 'what an automation may use never changes');
    end`,
  ],
};
