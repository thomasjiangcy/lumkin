import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { appendEvent, readEvents } from "../../src/conversation/events.ts";
import { Database } from "../../src/database/database.ts";

const NewDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return Database.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

it.live("reads a conversation's events in the order they were added", () =>
  Effect.gen(function* () {
    const first = yield* appendEvent({ conversationId: 1, type: "test", data: { n: 1 } });
    yield* appendEvent({ conversationId: 2, type: "test", data: "another conversation" });
    const second = yield* appendEvent({ conversationId: 1, type: "test", data: [null, "two"] });

    expect(yield* readEvents(1)).toEqual([first, second]);
    expect(first.data).toEqual({ n: 1 });
    expect(second.data).toEqual([null, "two"]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("never changes or deletes an event", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const event = yield* appendEvent({ conversationId: 1, type: "test", data: "kept" });

    yield* Effect.flip(sql`update events set type = 'changed'`);
    yield* Effect.flip(sql`delete from events`);
    yield* Effect.flip(
      sql`insert or replace into events values (${event.id}, 1, 'replaced', '""', 0)`,
    );

    expect(yield* readEvents(1)).toEqual([event]);
  }).pipe(Effect.provide(NewDatabase)),
);
