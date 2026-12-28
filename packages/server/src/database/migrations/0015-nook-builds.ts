import type { Migration } from "#database/migrator.ts";

export const nookBuilds: Migration = {
  name: "0015_nook_builds",
  statements: [
    `create table nook_builds (
      seq integer primary key,
      id text not null unique,
      nook_id text not null,
      name text not null,
      thread_id text not null unique references threads (id),
      from_thread_id text not null references threads (id),
      model text not null,
      other_model text,
      base_version integer,
      offer text,
      designs integer not null,
      looked_at text,
      failed_checks integer not null default 0,
      state text not null default 'building'
        check (state in ('building', 'asking', 'published', 'moved', 'failed')),
      created_at integer not null
    ) strict`,
    `create unique index nook_builds_unfinished on nook_builds (nook_id)
      where state in ('building', 'asking')`,
    "create index nook_builds_by_nook on nook_builds (nook_id, seq)",
    "create index nook_builds_by_origin on nook_builds (from_thread_id)",
  ],
};
