import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { RunAutomations, runDue, Trigger } from "#automations/runs.ts";
import { ownerId } from "#people.ts";
import { kindOf } from "#thread/kind.ts";
import { waitingInputs } from "#thread/queue.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { NewDatabase } from "./new-database.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const automation = (
  instructions: string,
  start: number,
  state: { readonly enabled?: boolean; readonly deleted?: boolean } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly id: number }>`
      insert into automations ${sql.insert({
        instructions,
        trigger: Schema.encodeSync(Schema.fromJsonString(Trigger))({ kind: "time", start }),
        enabled_at: state.enabled === false ? null : 0,
        deleted_at: state.deleted === true ? 0 : null,
        created_at: 0,
        changed_at: 0,
      })}
      returning id
    `;

    return row?.id ?? 0;
  });

const runs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{
    readonly automationId: number;
    readonly threadId: number;
    readonly dueAt: number;
  }>`
    select automation_id as automationId, thread_id as threadId, due_at as dueAt
    from automation_runs order by id
  `;
});

const settle = Effect.repeat(Effect.yieldNow, { times: 50 });

it.live("runs an automation once when it's due, in a thread of its own", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at("2026-12-21T09:00:00Z"));
    const id = yield* automation("Remind me to call Mum.", at("2026-12-21T10:00:00Z"));

    yield* Layer.build(RunAutomations);
    yield* settle;
    yield* TestClock.adjust("59 minutes");
    yield* settle;
    expect(yield* runs).toEqual([]);

    yield* TestClock.adjust("1 minute");
    yield* settle;
    const [run, ...others] = yield* runs;
    expect(others).toEqual([]);
    expect(run).toMatchObject({ automationId: id, dueAt: at("2026-12-21T10:00:00Z") });

    const threadId = run?.threadId ?? 0;
    expect(yield* kindOf(threadId)).toBe("automation");
    expect((yield* waitingInputs(threadId)).map(({ data }) => data)).toEqual([
      {
        authorId: yield* ownerId(),
        automationId: id,
        content: [
          {
            type: "text",
            text: `It's time for automation ${id}. Its instructions:\n\nRemind me to call Mum.`,
          },
        ],
      },
    ]);

    yield* TestClock.adjust("1 day");
    yield* settle;
    expect(yield* runs).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide([NewDatabase, toListeners, inProcess, TestClock.layer()])),
);

it.live("runs one that came due while Lumkin was down once, and none that are off or deleted", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at("2026-12-21T09:00:00Z"));
    const missed = yield* automation("Water the plants.", at("2026-12-20T18:00:00Z"));
    yield* automation("Off.", at("2026-12-20T18:00:00Z"), { enabled: false });
    yield* automation("Deleted.", at("2026-12-20T18:00:00Z"), { deleted: true });
    yield* automation("Later.", at("2026-12-22T09:00:00Z"));

    expect(yield* runDue()).toEqual(expect.objectContaining({ value: at("2026-12-22T09:00:00Z") }));
    expect(yield* runDue()).toEqual(expect.objectContaining({ value: at("2026-12-22T09:00:00Z") }));
    expect((yield* runs).map(({ automationId, dueAt }) => ({ automationId, dueAt }))).toEqual([
      { automationId: missed, dueAt: at("2026-12-20T18:00:00Z") },
    ]);
  }).pipe(Effect.provide([NewDatabase, toListeners, inProcess, TestClock.layer()])),
);

it.live("never changes or removes a deleted automation", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const kept = yield* automation("Kept.", 0);
    const deleted = yield* automation("Deleted.", 0, { deleted: true });

    yield* sql`update automations set enabled_at = null where id = ${kept}`;
    yield* Effect.flip(sql`update automations set deleted_at = null where id = ${deleted}`);
    yield* Effect.flip(sql`update automations set enabled_at = 5 where id = ${deleted}`);
    yield* Effect.flip(sql`delete from automations`);

    expect(
      yield* sql`select id, enabled_at as enabledAt, deleted_at as deletedAt from automations order by id`,
    ).toEqual([
      { id: kept, enabledAt: null, deletedAt: null },
      { id: deleted, enabledAt: 0, deletedAt: 0 },
    ]);
  }).pipe(Effect.provide(NewDatabase)),
);
