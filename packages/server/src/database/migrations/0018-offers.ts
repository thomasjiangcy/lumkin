import type { Migration } from "#database/migrator.ts";

export const offers: Migration = {
  name: "0018_offers",
  statements: [
    `create table offers (
      id text primary key,
      thread_id text not null references threads (id),
      offer text not null,
      about text not null,
      created_at integer not null
    ) strict`,
    `create index offers_by_thread on offers (thread_id)`,
  ],
};
