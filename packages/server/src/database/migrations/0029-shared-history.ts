import type { Migration } from "#database/migrator.ts";

export const sharedHistory: Migration = {
  name: "0029_shared_history",
  statements: [
    `alter table external_messages
      add column shared integer not null default 0 check (shared in (0, 1))`,
  ],
};
