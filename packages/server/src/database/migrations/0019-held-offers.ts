import type { Migration } from "#database/migrator.ts";

export const heldOffers: Migration = {
  name: "0019_held_offers",
  statements: [
    `alter table offers add column held_id text references automations (id)`,
    `create index offers_by_held on offers (held_id) where held_id is not null`,
  ],
};
