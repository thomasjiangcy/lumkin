import type { Migration } from "#database/migrator.ts";

export const asks: Migration = {
  name: "0012_asks",
  statements: [
    // A tool call that needs the owner to connect something. It stays started, and its turn waits,
    // until the owner connects it or answers: "declined" to go on without, "stopped" to end the turn.
    `create table asks (
      id integer primary key autoincrement,
      thread_id integer not null references threads (id),
      tool_call_id text not null,
      capability text not null,
      answer text check (answer in ('declined', 'stopped')),
      created_at integer not null,
      unique (thread_id, tool_call_id)
    ) strict`,
  ],
};
