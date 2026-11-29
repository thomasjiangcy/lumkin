import type { Migration } from "#database/migrator.ts";

export const idempotencyKeys: Migration = {
  name: "0005_idempotency_keys",
  statements: [
    // Kept after the message leaves the inbox, so that a retry is still recognised.
    `create table idempotency_keys (
      key text primary key,
      thread_id integer not null references threads (id),
      inbox_id integer not null,
      created_at integer not null
    ) strict`,
    "create index idempotency_keys_by_thread on idempotency_keys (thread_id)",
  ],
};
