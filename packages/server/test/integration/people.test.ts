import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import { ownerId } from "#people.ts";
import { NewDatabase } from "./new-database.ts";

it.live("always has one owner, unnamed at first, who stays the owner", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const owner = sql`select id, name from people where owner = 1`;

    expect(yield* owner).toEqual([{ id: 1, name: null }]);
    expect(yield* ownerId()).toBe(1);

    yield* sql`insert into people (created_at) values (0)`;

    // Not a second one, not another in their place, and never none.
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
