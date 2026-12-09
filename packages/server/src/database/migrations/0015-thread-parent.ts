import type { Migration } from "#database/migrator.ts";

export const threadParent: Migration = {
  name: "0015_thread_parent",
  statements: [
    // The message in main a thread hangs off, as a Slack thread does. Nothing on main.
    "alter table threads add column parent_event_id integer references events (id)",
    // A message has one thread at most. Threads without one don't count against each other.
    "create unique index one_thread_per_message on threads (parent_event_id)",
    `create trigger thread_parent_never_changes before update of parent_event_id on threads begin
      select raise(abort, 'the message a thread is on never changes');
    end`,
  ],
};
