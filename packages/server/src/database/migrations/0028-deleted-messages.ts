import type { Migration } from "#database/migrator.ts";

export const deletedMessages: Migration = {
  name: "0028_deleted_messages",
  statements: [
    `create index deleted_messages on events (thread_id, data ->> 'queueId') where type = 'deleted'`,
  ],
};
