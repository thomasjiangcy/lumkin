import type { Migration } from "#database/migrator.ts";

export const threadRead: Migration = {
  name: "0016_thread_read",
  statements: [
    // The last event the owner has seen in the thread. Nothing, before they've seen any.
    "alter table threads add column read_up_to integer",
  ],
};
