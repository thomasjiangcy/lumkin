import type { Migration } from "#database/migrator.ts";

export const eventVisibility: Migration = {
  name: "0009_event_visibility",
  statements: [
    `alter table calendar_events add column visibility text not null default 'default'
      check (visibility in ('default', 'public', 'private'))`,
    "update calendar_events set visibility = 'private' where private = 1",
    "alter table calendar_events drop column private",
    "update calendars set sync_token = null",
  ],
};
