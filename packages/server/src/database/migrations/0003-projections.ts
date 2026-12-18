import type { Migration } from "#database/migrator.ts";

export const projections: Migration = {
  name: "0003_projections",
  statements: [
    `create table message_text (
      event_id integer primary key references events (id),
      thread_id integer not null references threads (id),
      author_id integer references people (id),
      sent_at integer not null,
      text text not null
    ) strict`,
    "create index message_text_by_thread on message_text (thread_id, sent_at)",
    "create index message_text_by_author on message_text (author_id, sent_at)",
    `create table tool_call (
      id text not null,
      thread_id integer not null references threads (id),
      name text not null,
      input text not null,
      started_at integer not null,
      result text,
      failed integer check (failed in (0, 1)),
      finished_at integer,
      primary key (thread_id, id)
    ) strict`,
    "create index tool_call_by_thread on tool_call (thread_id, started_at)",
    "create index tool_call_by_name on tool_call (name, started_at)",
  ],
};
