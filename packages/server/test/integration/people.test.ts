import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";

import { isOwner, ownerId, personFor } from "#people.ts";
import { waitingInputs } from "#thread/queue.ts";
import { sendMessage } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { NewDatabase } from "./new-database.ts";

it.live("always has one owner, unnamed at first, who stays the owner", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const owner = sql`select id, name from people where owner = 1`;

    expect(yield* owner).toEqual([{ id: 1, name: null }]);
    expect(yield* ownerId()).toBe(1);

    yield* sql`insert into people (created_at) values (0)`;

    for (const change of [
      sql`insert into people (owner, created_at) values (1, 0)`,
      sql`update people set owner = 1 where id = 2`,
      sql`update people set owner = null where owner = 1`,
      sql`delete from people where owner = 1`,
    ]) {
      expect(yield* Effect.flip(change)).toMatchObject({ _tag: "SqlError" });
    }

    expect(yield* owner).toEqual([{ id: 1, name: null }]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("knows a person by their account, whatever they call themselves", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const owner = yield* ownerId();

    yield* sql`
      insert into identities (person_id, provider, external_id, name, created_at)
      values (${owner}, 'telegram', '7', 'Thomas', 0)
    `;

    const mei = yield* personFor("telegram", "8", "Mei");
    const impostor = yield* personFor("telegram", "9", "Thomas");

    expect(new Set([owner, mei, impostor]).size).toBe(3);
    expect(yield* personFor("telegram", "8", "Mei Lin")).toBe(mei);
    expect(yield* personFor("telegram", "7", "Tom")).toBe(owner);
    expect(yield* personFor("slack", "8", "Mei")).not.toBe(mei);
    expect(yield* isOwner("telegram", "9")).toBe(false);
    expect(
      yield* sql`select external_id as account, name from identities where provider = 'telegram' order by id`,
    ).toEqual([
      { account: "7", name: "Tom" },
      { account: "8", name: "Mei Lin" },
      { account: "9", name: "Thomas" },
    ]);
  }).pipe(Effect.provide(NewDatabase)),
);

it.live("keeps the name someone had when they wrote, and none for the owner", () =>
  Effect.gen(function* () {
    const content = [{ type: "text" as const, text: "Hi." }];
    const owner = yield* ownerId();
    const mei = yield* personFor("telegram", "8", "Mei");

    yield* sendMessage(1, mei, content);
    yield* personFor("telegram", "8", "Mei Lin");
    yield* sendMessage(1, mei, content);
    yield* sendMessage(1, owner, content);

    expect((yield* waitingInputs(1)).map(({ data }) => data)).toEqual([
      { authorId: mei, authorName: "Mei", content },
      { authorId: mei, authorName: "Mei Lin", content },
      { authorId: owner, content },
    ]);
  }).pipe(Effect.provide(Layer.mergeAll(NewDatabase, inProcess, toListeners))),
);
