CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE members (
      id text primary key,
      name text,
      operator integer check (operator = 1),
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX one_operator on members (operator);

CREATE TABLE passkey_links (
      token_hash text primary key,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX passkey_links_by_member on passkey_links (member_id);

CREATE TABLE invites (
      id text primary key,
      ask_id text not null unique,
      token_hash text not null unique,
      name text not null,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE TABLE passkeys (
      credential_id text primary key,
      member_id text not null references members (id),
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict;

CREATE INDEX passkeys_by_member on passkeys (member_id);

CREATE TABLE sessions (
      token_hash text primary key,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX sessions_by_member on sessions (member_id);
