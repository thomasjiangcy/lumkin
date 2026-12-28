CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;

CREATE TABLE versions (
      seq integer primary key autoincrement,
      files text not null,
      program text not null,
      functions text not null,
      thread_id text,
      live integer unique check (live = 1),
      created_at integer not null
    ) strict;

CREATE TABLE failures (
      seq integer primary key autoincrement,
      version integer not null references versions (seq),
      function text not null,
      message text not null,
      created_at integer not null
    ) strict;

CREATE INDEX failures_by_version on failures (version);
