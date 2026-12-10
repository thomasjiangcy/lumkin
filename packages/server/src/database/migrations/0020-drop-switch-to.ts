import type { Migration } from "#database/migrator.ts";

export const dropSwitchTo: Migration = {
  name: "0020_drop_switch_to",
  statements: [
    // What a switch is to is read from the call that asked, in the thread's events.
    `alter table asks drop column switch_to`,
  ],
};
