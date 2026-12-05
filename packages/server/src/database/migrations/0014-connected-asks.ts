import type { Migration } from "#database/migrator.ts";

export const connectedAsks: Migration = {
  name: "0014_connected_asks",
  statements: [
    // Asks can also be answered by connecting an account, which the call then says.
    `create table asks_new (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      tool_call_id text not null,
      capability text not null,
      answer text check (answer in ('declined', 'stopped', 'connected')),
      account text,
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict`,
    `insert into asks_new (id, thread_id, tool_call_id, capability, answer, created_at)
      select id, thread_id, tool_call_id, capability, answer, created_at from asks`,
    `drop table asks`,
    `alter table asks_new rename to asks`,
  ],
};
