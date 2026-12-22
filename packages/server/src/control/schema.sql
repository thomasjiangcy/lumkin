CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE members (
      id integer primary key autoincrement,
      owner integer check (owner = 1),
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX one_owner on members (owner);

CREATE TABLE passkey_links (
      token_hash text primary key,
      member_id integer not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX passkey_links_by_member on passkey_links (member_id);

CREATE TABLE passkeys (
      credential_id text primary key,
      member_id integer not null references members (id),
      public_key blob not null,
      counter integer not null,
      transports text not null,
      created_at integer not null
    ) strict;

CREATE INDEX passkeys_by_member on passkeys (member_id);

CREATE TABLE sessions (
      token_hash text primary key,
      member_id integer not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX sessions_by_member on sessions (member_id);
