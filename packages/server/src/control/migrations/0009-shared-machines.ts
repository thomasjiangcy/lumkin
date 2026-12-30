import type { Migration } from "#database/migrator.ts";

export const sharedMachines: Migration = {
  name: "0009_shared_machines",
  statements: ["alter table machines add column shared_at integer"],
};
