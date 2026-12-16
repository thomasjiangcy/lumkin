import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { databaseWith } from "#database/database.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";
import { addInput } from "#thread/queue.ts";
import { startThread } from "#thread/threads.ts";

const open = (directory: string, migrations: ReadonlyArray<Migration>) =>
  databaseWith(migrations).pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );

const say = (threadId: number, text: string) =>
  addInput({ threadId, data: { authorId: 1, content: [{ type: "text", text }] } });

it.live("numbers new threads in order", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      // The main thread is 1.
      expect([yield* startThread(), yield* startThread()]).toEqual([2, 3]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("refuses events and inputs for a thread that doesn't exist", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* Effect.flip(say(2, "Hi."))).toMatchObject({ _tag: "SqlError" });
      expect(
        yield* Effect.flip(
          sql`insert into events (thread_id, type, data, created_at) values (2, 'input', '{}', 0)`,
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

      expect(yield* main).toEqual([{ id: 1 }]);

      // Not a second one, not another in its place, and never none.
      for (const change of [
        sql`insert into threads (main, created_at) values (1, 0)`,
        sql`update threads set main = 1 where id = ${other}`,
        sql`update threads set main = null where main = 1`,
        sql`delete from threads where main = 1`,
      ]) {
        expect(yield* Effect.flip(change)).toMatchObject({ _tag: "SqlError" });
      }

      expect(yield* main).toEqual([{ id: 1 }]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("keeps the message a thread is on, and gives a message one thread at most", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`insert into events (thread_id, type, data, created_at) values (1, 'input', '{}', 0)`;
      yield* sql`insert into events (thread_id, type, data, created_at) values (1, 'input', '{}', 0)`;
      yield* sql`insert into threads (parent_event_id, created_at) values (1, 0)`;

      for (const change of [
        sql`insert into threads (parent_event_id, created_at) values (1, 0)`,
        sql`update threads set parent_event_id = 2 where parent_event_id = 1`,
        sql`update threads set parent_event_id = null where parent_event_id = 1`,
        sql`update threads set parent_event_id = 2 where main = 1`,
      ]) {
        expect(yield* Effect.flip(change)).toMatchObject({ _tag: "SqlError" });
      }

      expect(yield* sql`select id, parent_event_id as parent from threads order by id`).toEqual([
        { id: 1, parent: null },
        { id: 2, parent: 1 },
      ]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
