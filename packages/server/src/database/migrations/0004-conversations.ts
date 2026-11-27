import type { Migration } from "#database/migrator.ts";

export const conversations: Migration = {
  name: "0004_conversations",
  statements: [
    // Only what is fixed when a conversation starts. What happens in it is in its events.
    `create table conversations (
      id integer primary key autoincrement,
      created_at integer not null
    ) strict`,
    // Conversations that already have events or inputs, from when the first of them arrived.
    `insert into conversations (id, created_at)
      select conversation_id, min(created_at) from (
        select conversation_id, created_at from events
        union all
        select conversation_id, created_at from inbox
      )
      group by conversation_id`,
    // A claim on a conversation with nothing in it is left over from before, and can go.
    "delete from claims where conversation_id not in (select id from conversations)",

    // SQLite can't add a foreign key to a table, so each is rebuilt with one. Each keeps its
    // autoincrement counter, since ids of taken inputs and released claims must not come back.
    `create table events_new (
      id integer primary key autoincrement,
      conversation_id integer not null references conversations (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict`,
    "insert into events_new select id, conversation_id, type, data, created_at from events",
    "delete from sqlite_sequence where name = 'events_new'",
    "insert into sqlite_sequence (name, seq) select 'events_new', seq from sqlite_sequence where name = 'events'",
    "drop table events",
    "alter table events_new rename to events",
    "create index events_by_conversation on events (conversation_id, id)",
    `create trigger events_never_change before update on events begin
      select raise(abort, 'events never change');
    end`,
    `create trigger events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end`,

    `create table inbox_new (
      id integer primary key autoincrement,
      conversation_id integer not null references conversations (id),
      data text not null,
      created_at integer not null
    ) strict`,
    "insert into inbox_new select id, conversation_id, data, created_at from inbox",
    "delete from sqlite_sequence where name = 'inbox_new'",
    "insert into sqlite_sequence (name, seq) select 'inbox_new', seq from sqlite_sequence where name = 'inbox'",
    "drop table inbox",
    "alter table inbox_new rename to inbox",
    "create index inbox_by_conversation on inbox (conversation_id, id)",

    `create table claims_new (
      id integer primary key autoincrement,
      conversation_id integer not null unique references conversations (id),
      expires_at integer not null
    ) strict`,
    "insert into claims_new select id, conversation_id, expires_at from claims",
    "delete from sqlite_sequence where name = 'claims_new'",
    "insert into sqlite_sequence (name, seq) select 'claims_new', seq from sqlite_sequence where name = 'claims'",
    "drop table claims",
    "alter table claims_new rename to claims",
  ],
};
