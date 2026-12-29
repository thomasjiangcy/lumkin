import type { Migration } from "#database/migrator.ts";

export const machineSetup: Migration = {
  name: "0022_machine_setup",
  statements: [
    `alter table machines add column setup text`,
    `alter table machines add column setup_at integer`,
  ],
};
