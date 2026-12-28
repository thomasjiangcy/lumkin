import type { Migration } from "#database/migrator.ts";

const asBefore = (table: string) => `update ${table} set thread_id = (
      select automations.thread_id from automation_runs
      join automations on automations.id = automation_runs.automation_id
      where automation_runs.id = ${table}.run_id
    )`;

export const messagePlaces: Migration = {
  name: "0014_message_places",
  statements: [
    "alter table automation_messages add column thread_id text references threads (id)",
    "alter table automation_failures add column thread_id text references threads (id)",
    asBefore("automation_messages"),
    asBefore("automation_failures"),
    "drop index automation_messages_waiting",
    "drop index automation_failures_waiting",
    "create index automation_messages_by_thread on automation_messages (thread_id, event_id)",
    "create index automation_failures_by_thread on automation_failures (thread_id, event_id)",
  ],
};
