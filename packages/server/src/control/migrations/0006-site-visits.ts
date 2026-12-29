import type { Migration } from "#database/migrator.ts";

export const siteVisits: Migration = {
  name: "0006_site_visits",
  statements: [
    `create table site_visits (
      site text not null,
      place text not null,
      opened_at integer not null,
      refused integer check (refused in (0, 1))
    ) strict`,
    "create index site_visits_by_site on site_visits (place, site, opened_at)",
    "create index site_visits_by_time on site_visits (opened_at)",
  ],
};
