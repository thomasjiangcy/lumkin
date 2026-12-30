import type { Migration } from "#database/migrator.ts";

export const sentPolls: Migration = {
  name: "0012_sent_polls",
  statements: [
    `create table sent_polls (
      provider text not null,
      poll_id text not null,
      member_id text not null references members (id),
      external_id text not null,
      audience text not null check (audience in ('private', 'shared')),
      message_id text not null,
      created_at integer not null,
      primary key (provider, poll_id)
    ) strict`,
    "create index sent_polls_by_member on sent_polls (member_id)",
  ],
};
