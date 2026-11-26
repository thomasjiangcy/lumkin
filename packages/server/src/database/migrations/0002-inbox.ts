import type { Migration } from "#database/migrator.ts";

export const inbox: Migration = {
  name: "0002_inbox",
  statements: [
    // Without autoincrement, the id of a taken input could be used again.
    `create table inbox (
      id integer primary key autoincrement,
      conversation_id integer not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "create index inbox_by_conversation on inbox (conversation_id, id)",
  ],
};
