import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { claimConversation } from "../../src/conversation/claims.ts";
import { readEvents } from "../../src/conversation/events.ts";
import { addInput, takeInputs, waitingInputs } from "../../src/conversation/inbox.ts";
import { Database } from "../../src/database/database.ts";

const NewDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();

  return Database.pipe(
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ LUMKIN_DATA_DIR: directory }))),
  );
}).pipe(Layer.unwrap, Layer.provide(NodeFileSystem.layer));

const claim = Effect.map(claimConversation(), Option.getOrThrow);

it.live("moves waiting inputs into the conversation's events in order", () =>
  Effect.gen(function* () {
    const first = yield* addInput({
      conversationId: 1,
      data: { content: [{ type: "text", text: "first" }] },
    });
    const other = yield* addInput({
      conversationId: 2,
      data: { content: [{ type: "text", text: "another conversation" }] },
    });
    const second = yield* addInput({
      conversationId: 1,
      data: { content: [{ type: "text", text: "second" }] },
    });

    expect(yield* waitingInputs(1)).toEqual([first, second]);
    expect(yield* readEvents(1)).toEqual([]);

    const claimed = yield* claim;
    const taken = yield* takeInputs(claimed);

    expect(taken.map(({ type, data }) => ({ type, data }))).toEqual(
      [first, second].map(({ id, data, createdAt }) => ({
        type: "input",
        data: { inboxId: id, receivedAt: createdAt, content: data.content },
      })),
    );
    expect(yield* readEvents(1)).toEqual(taken);
    expect(yield* waitingInputs(1)).toEqual([]);
    expect(yield* waitingInputs(2)).toEqual([other]);
    expect(yield* takeInputs(claimed)).toEqual([]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("never uses an inbox id twice", () =>
  Effect.gen(function* () {
    const first = yield* addInput({
      conversationId: 1,
      data: { content: [{ type: "text", text: "first" }] },
    });
    yield* takeInputs(yield* claim);
    const second = yield* addInput({
      conversationId: 1,
      data: { content: [{ type: "text", text: "second" }] },
    });

    expect(second.id).toBeGreaterThan(first.id);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("leaves inputs waiting when taking them fails", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const inputs = [
      yield* addInput({ conversationId: 1, data: { content: [{ type: "text", text: "first" }] } }),
      yield* addInput({ conversationId: 1, data: { content: [{ type: "text", text: "second" }] } }),
    ];

    yield* sql`
      create trigger fail_second before insert on events
      when (select count(*) from events) = 1
      begin select raise(abort, 'failed'); end
    `;
    const error = yield* Effect.flip(takeInputs(yield* claim));

    expect(error._tag).toBe("SqlError");

    expect(yield* waitingInputs(1)).toEqual(inputs);
    expect(yield* readEvents(1)).toEqual([]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("moves each input once when several fibers add and take", () =>
  Effect.gen(function* () {
    yield* addInput({ conversationId: 1, data: { content: [] } });
    const claimed = yield* claim;
    const add = Effect.forEach(Array.from({ length: 50 }), () =>
      addInput({ conversationId: 1, data: { content: [] } }),
    );
    const take = Effect.repeat(takeInputs(claimed), { times: 50 });

    yield* Effect.all([add, add, take, take], { concurrency: "unbounded" });
    yield* takeInputs(claimed);

    const events = yield* readEvents(1);
    const inboxIds = events.map((event) =>
      event.type === "input" ? event.data.inboxId : undefined,
    );

    expect(inboxIds).toEqual(Array.from({ length: 101 }, (_, index) => index + 1));
    expect(yield* waitingInputs(1)).toEqual([]);
  }).pipe(Effect.provide(NewDatabase)),
);
