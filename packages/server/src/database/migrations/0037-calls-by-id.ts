import type { Migration } from "#database/migrator.ts";

export const callsById: Migration = {
  name: "0037_calls_by_id",
  statements: [
    `create index started_calls on events (thread_id, data ->> 'toolCallId') where type = 'tool-started'`,
  ],
};
