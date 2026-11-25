CREATE TABLE migrations (
      id integer primary key,
      name text not null,
      hash text not null,
      applied_at integer not null
    ) strict;
