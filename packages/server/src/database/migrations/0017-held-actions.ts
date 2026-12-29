import type { Migration } from "#database/migrator.ts";

export const heldActions: Migration = {
  name: "0017_held_actions",
  statements: [
    `create table held_actions (
      id text primary key,
      thread_id text not null references threads (id),
      tool_call_id text not null,
      action text not null,
      state text not null,
      goes_at integer,
      question text,
      answer text,
      problem text,
      link text,
      replaced_by text references held_actions (id),
      told integer not null default 0,
      created_at integer not null,
      changed_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict`,
    "create index held_actions_replaced on held_actions (replaced_by)",
    `create index held_actions_open on held_actions (state) where state in ('going', 'sending')`,
    `create index held_actions_untold on held_actions (thread_id)
      where told = 0 and state in ('done', 'dropped', 'failed', 'unsure')`,
  ],
};
