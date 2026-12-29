import type { Migration } from "#database/migrator.ts";

export const privateLooks: Migration = {
  name: "0020_private_looks",
  statements: [
    `alter table automation_messages add column held_id text references held_actions (id)`,
    `create index automation_messages_by_held on automation_messages (held_id)
      where held_id is not null`,
    `drop index held_actions_untold`,
    `create index held_actions_untold on held_actions (thread_id)
      where told = 0 and state in ('done', 'dropped', 'failed', 'unsure', 'outdated')`,
  ],
};
