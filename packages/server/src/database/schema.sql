CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE conversations (
      id integer primary key autoincrement,
      created_at integer not null
    ) strict;

CREATE TABLE "events" (
      id integer primary key autoincrement,
      conversation_id integer not null references conversations (id),
      type text not null,
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX events_by_conversation on events (conversation_id, id);

CREATE TRIGGER events_never_change before update on events begin
      select raise(abort, 'events never change');
    end;

CREATE TRIGGER events_are_kept before delete on events begin
      select raise(abort, 'events are never deleted');
    end;

CREATE TABLE "inbox" (
      id integer primary key autoincrement,
      conversation_id integer not null references conversations (id),
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX inbox_by_conversation on inbox (conversation_id, id);

CREATE TABLE "claims" (
      id integer primary key autoincrement,
      conversation_id integer not null unique references conversations (id),
      expires_at integer not null
    ) strict;

CREATE TABLE idempotency_keys (
      key text primary key,
      conversation_id integer not null references conversations (id),
      inbox_id integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX idempotency_keys_by_conversation on idempotency_keys (conversation_id);

CREATE TABLE files (
      hash text primary key,
      media_type text not null,
      size integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE passkey_links (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE passkeys (
      credential_id text primary key,
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict;

CREATE TABLE sessions (
      token_hash text primary key,
      expires_at integer not null,
      created_at integer not null
    ) strict;
