import type { Migration } from "#database/migrator.ts";

export const sentOnAnyChannel: Migration = {
  name: "0005_sent_on_any_channel",
  statements: [
    "alter table new_sign_ins rename column telegram_chat_id to external_id",
    "alter table new_sign_ins rename column telegram_message_id to external_message_id",
    "alter table new_sign_ins add column provider text",
    "update new_sign_ins set provider = 'telegram' where external_id is not null",
    `update settings set value = json_set(
       json_remove(value, '$.chatId'),
       '$.provider', 'telegram',
       '$.externalId', value ->> '$.chatId'
     ) where key = 'release.told'`,
  ],
};
