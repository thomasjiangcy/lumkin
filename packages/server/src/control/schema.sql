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
    , unconfirmed integer check (unconfirmed = 1), device text, last_used_at integer) strict;

CREATE INDEX passkeys_by_member on passkeys (member_id);

CREATE TABLE pairing_links (
      token_hash text primary key,
      provider text not null,
      member_id text not null references members (id),
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX pairing_links_by_member on pairing_links (member_id);

CREATE TABLE linked_accounts (
      provider text not null,
      external_id text not null,
      member_id text not null references members (id),
      created_at integer not null,
      primary key (provider, external_id)
    ) strict;

CREATE INDEX linked_accounts_by_member on linked_accounts (member_id);

CREATE TABLE linked_groups (
      provider text not null,
      external_id text not null,
      member_id text not null references members (id),
      created_at integer not null,
      primary key (provider, external_id)
    ) strict;

CREATE INDEX linked_groups_by_member on linked_groups (member_id);

CREATE TABLE connected_accounts (
      provider text not null,
      external_id text not null,
      member_id text not null references members (id),
      created_at integer not null,
      primary key (provider, external_id, member_id)
    ) strict;

CREATE INDEX connected_accounts_by_member on connected_accounts (member_id);

CREATE TABLE shared_files (
      token_hash text primary key,
      member_id text not null references members (id),
      hash text not null,
      name text,
      expires_at integer not null,
      created_at integer not null
    ) strict;

CREATE INDEX shared_files_by_member on shared_files (member_id);

CREATE TABLE secrets (
      name text primary key,
      nonce blob not null,
      ciphertext blob not null,
      tag blob not null
    ) strict;

CREATE TABLE settings (
      key text primary key,
      value text not null,
      changed_at integer not null
    ) strict;

CREATE TABLE sessions (
      seq integer primary key autoincrement,
      id text not null unique,
      token_hash text not null unique,
      member_id text not null references members (id),
      device text not null,
      last_used_at integer not null,
      expires_at integer not null,
      created_at integer not null
    , passkey_id text
      references passkeys (credential_id) on delete set null) strict;

CREATE INDEX sessions_by_member on sessions (member_id);

CREATE TABLE new_sign_ins (
      session_id text primary key,
      member_id text not null references members (id),
      device text not null,
      answer text check (answer in ('confirmed', 'ended')),
      external_id text,
      external_message_id text,
      closed_at integer,
      created_at integer not null, notified_at integer, provider text,
      check ((external_id is null) = (external_message_id is null))
    ) strict;

CREATE INDEX new_sign_ins_by_member on new_sign_ins (member_id);

CREATE TABLE nooks (
      id text primary key,
      owner_id text not null references members (id),
      name text not null,
      identifier text not null,
      about text not null,
      scene text not null,
      keep_updated text not null default '',
      changed_at integer,
      deleted_at integer,
      created_at integer not null
    ) strict;

CREATE INDEX nooks_by_owner on nooks (owner_id);

CREATE UNIQUE INDEX nooks_by_name on nooks (owner_id, name) where deleted_at is null;

CREATE UNIQUE INDEX nooks_by_identifier on nooks (owner_id, identifier) where deleted_at is null;

CREATE TABLE nook_access (
      nook_id text not null references nooks (id),
      member_id text not null references members (id),
      level text not null check (level in ('see', 'use', 'change')),
      created_at integer not null,
      primary key (nook_id, member_id)
    ) strict;

CREATE INDEX nook_access_by_member on nook_access (member_id);

CREATE TABLE nook_groups (
      nook_id text not null references nooks (id),
      provider text not null,
      external_id text not null,
      level text not null check (level in ('see', 'use')),
      created_at integer not null, posted_at integer,
      primary key (nook_id, provider, external_id)
    ) strict;

CREATE INDEX nook_groups_by_group on nook_groups (provider, external_id);

CREATE TABLE site_visits (
      site text not null,
      place text not null,
      opened_at integer not null,
      refused integer check (refused in (0, 1))
    ) strict;

CREATE INDEX site_visits_by_site on site_visits (place, site, opened_at);

CREATE INDEX site_visits_by_time on site_visits (opened_at);

CREATE TABLE machines (
      id text primary key,
      member_id text not null references members (id),
      name text not null,
      public_key blob not null unique check (length(public_key) = 32),
      os text not null check (os in ('macos', 'linux', 'windows')),
      os_version text not null,
      arch text not null check (arch in ('arm64', 'x64')),
      version text not null,
      setup text,
      setup_at integer,
      last_seen_at integer not null,
      removed_at integer,
      created_at integer not null
    , shared_at integer) strict;

CREATE UNIQUE INDEX machines_by_name on machines (member_id, name) where removed_at is null;

CREATE TRIGGER removed_machines_never_change before update on machines
      when old.removed_at is not null begin
      select raise(abort, 'a removed machine never changes');
    end;

CREATE TRIGGER machines_are_kept before delete on machines begin
      select raise(abort, 'machines are never deleted');
    end;

CREATE TABLE snapshots (
      id text primary key,
      name text not null,
      os text not null,
      member_id text references members (id),
      removed_at integer,
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX snapshots_by_name on snapshots (coalesce(member_id, ''), name)
      where removed_at is null;

CREATE INDEX snapshots_by_member on snapshots (member_id);

CREATE TABLE snapshot_images (
      id text primary key,
      snapshot_id text not null references snapshots (id),
      machine_id text references machines (id),
      format text not null,
      arch text not null,
      recipe_hash text not null,
      state text not null,
      failure text,
      size_bytes integer,
      built_at integer,
      changed_at integer not null,
      removed_at integer,
      created_at integer not null
    ) strict;

CREATE INDEX snapshot_images_by_snapshot on snapshot_images (snapshot_id);

CREATE INDEX snapshot_images_by_machine on snapshot_images (machine_id)
      where removed_at is null;

CREATE TABLE snapshot_packages (
      id text primary key,
      snapshot_id text not null references snapshots (id),
      manager text not null,
      name text not null,
      member_id text not null references members (id),
      removed_by text references members (id),
      removed_at integer,
      created_at integer not null
    ) strict;

CREATE UNIQUE INDEX snapshot_packages_by_name on snapshot_packages (snapshot_id, manager, name)
      where removed_at is null;

CREATE INDEX snapshot_packages_by_member on snapshot_packages (member_id);

CREATE INDEX snapshot_packages_by_remover on snapshot_packages (removed_by);

CREATE TABLE sent_polls (
      provider text not null,
      poll_id text not null,
      member_id text not null references members (id),
      external_id text not null,
      audience text not null check (audience in ('private', 'shared')),
      message_id text not null,
      created_at integer not null,
      primary key (provider, poll_id)
    ) strict;

CREATE INDEX sent_polls_by_member on sent_polls (member_id);

CREATE INDEX sessions_by_passkey on sessions (passkey_id);

CREATE TABLE "push_devices" (
      session_id text primary key,
      address text unique,
      token text unique,
      app text,
      team text,
      sandbox integer check (sandbox in (0, 1)),
      key text not null,
      missed_at integer,
      created_at integer not null,
      check (
        iif(
          address is null,
          token is not null and app is not null and team is not null and sandbox is not null,
          token is null and app is null and team is null and sandbox is null
        )
      )
    ) strict;
