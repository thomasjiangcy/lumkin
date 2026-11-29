import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { databaseWith } from "#database/database.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";
import { addInput } from "#thread/inbox.ts";
import { startThread } from "#thread/threads.ts";

const open = (directory: string, migrations: ReadonlyArray<Migration>) =>
  databaseWith(migrations).pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );

const say = (threadId: number, text: string) =>
  addInput({ threadId, data: { content: [{ type: "text", text }] } });

it.live("numbers new threads in order", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      expect([yield* startThread(), yield* startThread()]).toEqual([1, 2]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("refuses events and inputs for a thread that doesn't exist", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* Effect.flip(say(1, "Hi."))).toMatchObject({ _tag: "SqlError" });
      expect(
        yield* Effect.flip(
          sql`insert into events (thread_id, type, data, created_at) values (1, 'input', '{}', 0)`,
        ),
      ).toMatchObject({ _tag: "SqlError" });
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
