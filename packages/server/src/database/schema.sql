CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE events (
      id integer primary key autoincrement,
      conversation_id integer not null,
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

CREATE TABLE inbox (
      id integer primary key autoincrement,
      conversation_id integer not null,
      data text not null,
      created_at integer not null
    ) strict;

CREATE INDEX inbox_by_conversation on inbox (conversation_id, id);

CREATE TABLE claims (
      id integer primary key autoincrement,
      conversation_id integer not null unique,
      expires_at integer not null
    ) strict;
