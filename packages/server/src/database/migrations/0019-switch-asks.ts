import type { Migration } from "#database/migrator.ts";

export const switchAsks: Migration = {
  name: "0019_switch_asks",
  statements: [
    // An ask for a model can be to switch to one connected already, which the owner confirms.
    `alter table asks add column switch_to text`,
  ],
};
