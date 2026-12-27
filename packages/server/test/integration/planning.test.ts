import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { createAutomation, keptAutomations, onlyReads } from "#automations/automations.ts";
import { recordFailure } from "#automations/failures.ts";
import { planAhead, planning } from "#automations/planner.ts";
import type { Change } from "#automations/planning.ts";
import { runDue } from "#automations/runs.ts";
import { guessTimeZone } from "#settings.ts";
import { quietThread } from "#thread/quiet.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { calls, emulatedModel, setRules, startEmulator } from "./emulator.ts";
import { main, NewDatabase, owner, side } from "./new-database.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const Services = Layer.mergeAll(NewDatabase, toListeners, inProcess, TestClock.layer());

const start = Effect.gen(function* () {
  yield* TestClock.setTime(at("2026-12-22T07:00:00Z"));
  yield* guessTimeZone("Asia/Tokyo");
});

const logged = Effect.fnUntraced(function* (threadId: string, type: string, data: object) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into events ${sql.insert({
    id: randomUUID(),
    thread_id: threadId,
    type,
    data: JSON.stringify(data),
    created_at: at("2026-12-22T06:00:00Z"),
  })}`;
});

const says = (threadId: string, text: string, more: object = {}) =>
  Effect.andThen(
    logged(threadId, "input", {
      queueId: randomUUID(),
      authorId: owner,
      receivedAt: at("2026-12-22T06:00:00Z"),
      content: [{ type: "text", text }],
      ...more,
    }),
    logged(threadId, "turn-finished", { reason: "done" }),
  );

const change = (given: Partial<Change> & Pick<Change, "do">): Change => ({
  id: null,
  name: null,
  instructions: null,
  at: null,
  ...given,
});

const bakery = change({
  do: "add",
  name: "Rosie's on New Year's Day",
  instructions: "Find out if Rosie's opens on New Year's Day.",
  at: "2026-12-31T10:00",
});

const answers = (changes: ReadonlyArray<Change>, match = {}) => ({
  id: randomUUID(),
  match,
  reply: [{ type: "object", value: { changes } }],
});

const Asked = Schema.Array(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({ parts: Schema.Array(Schema.Struct({ text: Schema.String })) }),
    ),
  }),
);

const planner = Effect.gen(function* () {
  const { url } = yield* startEmulator([]);

  return {
    plan: (threadId: string, rules: ReadonlyArray<unknown>) =>
      Effect.andThen(
        setRules(url, rules),
        planAhead(threadId).pipe(Effect.provide(emulatedModel(url))),
      ),
    asked: Effect.flatMap(calls(url), Schema.decodeUnknownEffect(Asked)).pipe(
      Effect.map((all) => all.map(({ messages }) => messages.at(-1)?.parts[0]?.text ?? "")),
    ),
  };
});

const kept = Effect.map(keptAutomations(), (all) =>
  all.map(({ id, name, threadId, madeBy, readOnly }) => ({ id, name, threadId, madeBy, readOnly })),
);

it.live(
  "sets up something of its own in the thread, which only reads, and changes or cancels it",
  () =>
    Effect.gen(function* () {
      yield* start;
      const { plan, asked } = yield* planner;
      yield* says(side, "Is Rosie's open on New Year's Day?", { authorName: "Mia" });

      yield* plan(side, [answers([bakery])]);
      const [made, ...others] = yield* kept;
      expect(others).toEqual([]);
      expect(made).toMatchObject({
        name: "Rosie's on New Year's Day",
        threadId: side,
        madeBy: "lumkin",
        readOnly: true,
      });
      const id = made?.id ?? "";

      yield* says(side, "We'll know more on the 30th.");
      yield* plan(side, [answers([change({ do: "change", id, at: "2026-12-30T18:00" })])]);
      yield* says(side, "Forget it, we're going to Dad's.");
      yield* plan(side, [answers([change({ do: "cancel", id })])]);
      expect(yield* kept).toEqual([]);

      const [first, second, third] = yield* asked;
      expect(first).toContain("It's Tuesday 2026-12-22 16:00 in Asia/Tokyo.");
      expect(first).toContain("# What's already set up here\n\nNothing.");
      expect(first).toContain("A group chat");
      expect(first).toContain(`"from":"Mia","text":"Is Rosie's open on New Year's Day?"`);
      expect(second).toContain(
        `${id}: Rosie's on New Year's Day, for 2026-12-31T10:00:00.000+09:00[Asia/Tokyo], made by you. Instructions: Find out if Rosie's opens on New Year's Day.`,
      );
      expect(second?.split("## New messages")[1]).not.toContain("Is Rosie's open");
      expect(second?.split("## Earlier messages")[1]).toContain("Is Rosie's open");
      expect(third).toContain("for 2026-12-30T18:00");
    }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("can't touch what the owner made, or see what's set up elsewhere", () =>
  Effect.gen(function* () {
    yield* start;
    const { plan, asked } = yield* planner;
    yield* says(side, "Bins on Thursday, please.");
    yield* says(main, "And find my present.");
    const given = { instructions: "Look it up.", readOnly: false, at: "2026-12-24T09:00" };
    const bins = yield* createAutomation(side, { ...given, name: "Bins" });
    const secret = yield* createAutomation(main, { ...given, name: "Secret present" });
    const before = yield* kept;

    yield* plan(side, [
      answers([
        change({ do: "cancel", id: bins.id }),
        change({ do: "change", id: bins.id, name: "Mine" }),
        change({ do: "cancel", id: secret.id }),
      ]),
    ]);

    expect(yield* kept).toEqual(before);
    const [first, again, ...more] = yield* asked;
    expect(more).toEqual([]);
    expect(first).toContain("Bins, for 2026-12-24T09:00");
    expect(first).not.toContain("Secret present");
    expect(again).toContain(
      "Change 1: You can only change or cancel what you made that's still to come: nothing.",
    );
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("asks once more when a change can't be right, then keeps what is", () =>
  Effect.gen(function* () {
    yield* start;
    const { plan, asked } = yield* planner;
    yield* says(side, "Is Rosie's open on New Year's Day?");
    const late = { ...bakery, name: "Late", at: "2026-12-01T10:00" };

    yield* plan(side, [
      answers([bakery, late], { textContains: "What's wrong with it" }),
      answers([bakery, late, change({ do: "add", name: "Nothing else" })]),
    ]);

    expect((yield* kept).map(({ name }) => name)).toEqual([bakery.name]);
    const [, again] = yield* asked;
    expect(again).toContain(
      'Change 2: 2026-12-01T10:00 has passed. Give a time that\'s still to come.\nChange 3: "add" needs "name", "instructions" and "at".',
    );
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("keeps at most 10 of its own in a thread", () =>
  Effect.gen(function* () {
    yield* start;
    const { plan } = yield* planner;
    yield* says(side, "So much to look into.");
    yield* plan(side, [answers(Array.from({ length: 12 }, () => bakery))]);

    expect(yield* kept).toHaveLength(10);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("sets nothing up while the owner has it turned off, or their time zone isn't known", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at("2026-12-22T07:00:00Z"));
    const sql = yield* SqlClient.SqlClient;
    const { plan, asked } = yield* planner;
    yield* says(side, "Is Rosie's open?");
    yield* plan(side, [answers([bakery])]);

    yield* guessTimeZone("Asia/Tokyo");
    yield* sql`insert into settings (key, value, changed_at) values ('schedule.unasked', 'false', 0)`;
    yield* says(side, "And the florist?");
    expect(yield* quietThread(planning.progress, planning.onlyGroups)).toBe(side);
    yield* plan(side, [answers([bakery])]);

    expect(yield* asked).toEqual([]);
    expect(yield* kept).toEqual([]);
    expect(yield* quietThread(planning.progress, planning.onlyGroups)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("runs its own like any other, but says nothing when one fails", () =>
  Effect.gen(function* () {
    yield* start;
    const sql = yield* SqlClient.SqlClient;
    const { plan } = yield* planner;
    yield* says(side, "Is Rosie's open on New Year's Day?");
    yield* plan(side, [answers([bakery])]);
    const asked = { instructions: "Look it up.", readOnly: false, at: "2026-12-31T10:00" };
    yield* says(main, "And look something up.");
    yield* createAutomation(main, { ...asked, name: "Asked for" });

    yield* TestClock.setTime(at("2026-12-31T01:00:00Z"));
    yield* runDue();
    const runs = yield* sql<{ readonly threadId: string; readonly name: string }>`
      select automation_runs.thread_id as threadId, name from automation_runs
      join automations on automations.id = automation_id
    `;
    expect(runs).toHaveLength(2);

    for (const { threadId, name } of runs) {
      expect(yield* onlyReads(threadId)).toBe(name === bakery.name);
      yield* recordFailure(threadId);
    }
    expect(
      yield* sql`
        select name from automation_failures
        join automation_runs on automation_runs.id = run_id
        join automations on automations.id = automation_id
      `,
    ).toEqual([{ name: "Asked for" }]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("never lets one of its own do more than read, or change who made one", () =>
  Effect.gen(function* () {
    yield* start;
    const sql = yield* SqlClient.SqlClient;
    const { plan } = yield* planner;
    yield* says(side, "Is Rosie's open on New Year's Day?");
    yield* plan(side, [answers([bakery])]);
    const all = sql`select made_by as madeBy, read_only as readOnly from automations`;

    yield* Effect.flip(sql`update automations set made_by = 'owner'`);
    yield* Effect.flip(sql`
      insert into automations (id, thread_id, name, instructions, trigger, enabled_at, created_at,
        changed_at, read_only, made_by)
      select ${randomUUID()}, thread_id, name, instructions, trigger, enabled_at, created_at,
        changed_at, 0, 'lumkin' from automations
    `);
    expect(yield* all).toEqual([{ madeBy: "lumkin", readOnly: 1 }]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("leaves the owner's private chats to the looks", () =>
  Effect.gen(function* () {
    yield* start;
    yield* says(main, "Is Rosie's open?");

    expect(yield* quietThread(planning.progress)).toBe(main);
    expect(yield* quietThread(planning.progress, planning.onlyGroups)).toBeUndefined();
  }).pipe(Effect.scoped, Effect.provide(Services)),
);
