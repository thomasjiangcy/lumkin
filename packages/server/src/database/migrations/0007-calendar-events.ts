import type { Migration } from "#database/migrator.ts";

export const calendarEvents: Migration = {
  name: "0007_calendar_events",
  statements: [
    `create table calendar_events (
      id integer primary key autoincrement,
      title text not null,
      starts text not null,
      ends text not null,
      time_zone text,
      place text not null,
      notes text not null,
      deleted_at integer,
      created_at integer not null,
      changed_at integer not null,
      check (length(starts) = case when time_zone is null then 10 else 16 end),
      check (length(ends) = length(starts))
    ) strict`,
    `create index calendar_events_by_end on calendar_events (ends) where deleted_at is null`,
  ],
};
