import type { Migration } from "#database/migrator.ts";

export const scripts: Migration = {
  name: "0031_scripts",
  statements: [
    `alter table automations add column command text
      check (command is null or instructions is not null)`,
    `alter table automations add column posts_output integer
      check (posts_output in (0, 1) and command is not null or posts_output is null and command is null)`,
    `alter table automation_runs add column outcome text
      check (outcome in ('running', 'worked', 'failed'))`,
  ],
};
