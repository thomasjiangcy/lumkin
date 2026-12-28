import type { Migration } from "#database/migrator.ts";

export const groupNames: Migration = {
  name: "0011_group_names",
  statements: [
    "alter table external_threads add column name text",
    `update external_threads set name = (
      select json_extract(payload, '$.chat.title') from external_messages
      where external_thread_id = external_threads.id and direction = 'in'
      order by external_messages.seq desc limit 1
    ) where audience = 'shared'`,
  ],
};
