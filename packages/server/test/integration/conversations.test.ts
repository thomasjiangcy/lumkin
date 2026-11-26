import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { claimConversation } from "#conversation/claims.ts";
import { startConversation } from "#conversation/conversations.ts";
import { appendEvent } from "#conversation/events.ts";
import { addInput, takeInputs } from "#conversation/inbox.ts";
import { databaseWith } from "#database/database.ts";
import { migrations } from "#database/migrations/index.ts";
import type { Migration } from "#database/migrator.ts";

const open = (directory: string, migrations: ReadonlyArray<Migration>) =>
  databaseWith(migrations).pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );

const say = (conversationId: number, text: string) =>
  addInput({ conversationId, data: { content: [{ type: "text", text }] } });

it.live("numbers new conversations in order", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      expect([yield* startConversation(), yield* startConversation()]).toEqual([1, 2]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("refuses events and inputs for a conversation that doesn't exist", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* Effect.flip(say(1, "Hi."))).toMatchObject({ _tag: "SqlError" });
      expect(
        yield* Effect.flip(
          sql`insert into events (conversation_id, type, data, created_at) values (1, 'input', '{}', 0)`,
        ),
      ).toMatchObject({ _tag: "SqlError" });
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);

it.live("gives the conversations already in a database a row, and keeps every counter", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped();

    // Before conversations had a table: conversation 3 has events, 5 only a waiting input. Each
    // starts when the first of them was added.
    const before = yield* Effect.gen(function* () {
      yield* say(3, "Hi.");
      const claim = Option.getOrThrow(yield* claimConversation());
      const [first] = yield* takeInputs(claim);
      yield* appendEvent(claim, { type: "turn-finished", data: { reason: "done" } });
      const waiting = yield* say(5, "Hello.");

      return { first, waiting, claim };
    }).pipe(Effect.provide(open(directory, migrations.slice(0, 3))));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      expect(yield* sql`select id, created_at from conversations order by id`).toEqual([
        { id: 3, created_at: before.first?.createdAt },
        { id: 5, created_at: before.waiting.createdAt },
      ]);
      expect(yield* sql`select count(*) as count from events`).toEqual([{ count: 2 }]);

      // Ids already handed out are not handed out again.
      expect((yield* say(5, "Again.")).id).toBe(before.waiting.id + 1);
      expect(yield* startConversation()).toBe(6);
      const claimed = yield* sql<{ id: number }>`select id from claims`;
      expect(claimed).toEqual([{ id: before.claim.id }]);
    }).pipe(Effect.provide(open(directory, migrations)));
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
