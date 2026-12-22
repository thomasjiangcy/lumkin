import type { Migration } from "#database/migrator.ts";

export const automationFailures: Migration = {
  name: "0006_automation_failures",
  statements: [
    `create table automation_failures (
      run_id integer primary key references automation_runs (id),
      event_id integer unique references events (id),
      created_at integer not null
    ) strict`,
    `create index automation_failures_waiting on automation_failures (run_id)
      where event_id is null`,
  ],
};
