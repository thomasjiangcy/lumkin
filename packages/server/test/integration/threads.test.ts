import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem } from "effect";
import { SqlClient } from "effect/sql";

import { databaseIn } from "#database/open.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";
import { addInput } from "#thread/queue.ts";
import { mainThread, startThread } from "#thread/threads.ts";
import { nothing } from "./new-database.ts";

const open = (directory: string, migrations: ReadonlyArray<Migration>) =>
  databaseIn(directory, "lumkin.db", migrations);

const say = (threadId: string, text: string) =>
  addInput({ threadId, data: { authorId: nothing, content: [{ type: "text", text }] } });

it.live("gives each new thread an id of its own", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      expect(yield* startThread()).not.toBe(yield* startThread());
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("refuses events and inputs for a thread that doesn't exist", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* Effect.flip(say(nothing, "Hi."))).toMatchObject({ _tag: "SqlError" });
      expect(
        yield* Effect.flip(
          sql`insert into events (id, thread_id, type, data, created_at)
            values ('event', ${nothing}, 'input', '{}', 0)`,
        ),
      ).toMatchObject({ _tag: "SqlError" });
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("always has one main thread, which stays the main one", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const main = sql`select id from threads where main = 1`;
      const other = yield* startThread();

      const before = yield* main;
      expect(before).toHaveLength(1);

      for (const change of [
        sql`insert into threads (id, main, created_at) values ('second', 1, 0)`,
        sql`update threads set main = 1 where id = ${other}`,
        sql`update threads set main = null where main = 1`,
        sql`delete from threads where main = 1`,
      ]) {
        expect(yield* Effect.flip(change)).toMatchObject({ _tag: "SqlError" });
      }

      expect(yield* main).toEqual(before);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("keeps the message a thread is on, and gives a message one thread at most", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const main = yield* mainThread();
      for (const id of ["one", "two"]) {
        yield* sql`insert into events (id, thread_id, type, data, created_at)
          values (${id}, ${main}, 'input', '{}', 0)`;
      }
      yield* sql`insert into threads (id, parent_event_id, created_at) values ('on one', 'one', 0)`;

      for (const change of [
        sql`insert into threads (id, parent_event_id, created_at) values ('again', 'one', 0)`,
        sql`update threads set parent_event_id = 'two' where parent_event_id = 'one'`,
        sql`update threads set parent_event_id = null where parent_event_id = 'one'`,
        sql`update threads set parent_event_id = 'two' where main = 1`,
      ]) {
        expect(yield* Effect.flip(change)).toMatchObject({ _tag: "SqlError" });
      }

      expect(yield* sql`select id, parent_event_id as parent from threads order by rowid`).toEqual([
        { id: main, parent: null },
        { id: "on one", parent: "one" },
      ]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
