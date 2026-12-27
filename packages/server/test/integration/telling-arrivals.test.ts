import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { addArrival, setSorted, type Sorted } from "#arrivals/arrivals.ts";
import { latestPrivateThread, setUpForArrivals, startedByArrivals } from "#automations/arrivals.ts";
import {
  deleteScheduled,
  keptAutomations,
  listScheduled,
  onlyReads,
  upcomingHere,
  updateAutomation,
} from "#automations/automations.ts";
import { described } from "#automations/described.ts";
import { recordFailure } from "#automations/failures.ts";
import { sendFromRun } from "#automations/messages.ts";
import { runDue } from "#automations/runs.ts";
import { threadFor, unsentReplies } from "#external/threads.ts";
import { guessTimeZone } from "#settings.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { main, NewDatabase, owner, side } from "./new-database.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(`${iso}+09:00`));

const Services = Layer.mergeAll(NewDatabase, toListeners, inProcess, TestClock.layer());

const start = Effect.gen(function* () {
  yield* TestClock.setTime(at("2026-12-20T09:00"));
  yield* guessTimeZone("Asia/Tokyo");
  yield* says(main);
  yield* setUpForArrivals();
});

const linkedTo = (audience: "private" | "shared") =>
  Effect.map(threadFor("telegram", audience, audience), ({ threadId }) => threadId);

const says = Effect.fnUntraced(function* (threadId: string, authorId = owner) {
  const sql = yield* SqlClient.SqlClient;

  for (const [type, data] of [
    [
      "input",
      { queueId: randomUUID(), authorId, receivedAt: 0, content: [{ type: "text", text: "Hi" }] },
    ],
    ["turn-finished", { reason: "done" }],
  ] as const) {
    yield* sql`insert into events ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      type,
      data: JSON.stringify(data),
      created_at: 0,
    })}`;
  }
});

const arrives = Effect.fnUntraced(function* (title: string, sorted: Sorted) {
  const sql = yield* SqlClient.SqlClient;

  yield* addArrival({
    source: "email",
    account: "ana@example.com",
    externalId: `thread-${title}`,
    sender: "Cy <cy@example.com>",
    title,
    text: `About ${title}.`,
    arrivedAt: yield* Effect.clockWith(({ currentTimeMillis }) => currentTimeMillis),
  });
  const [added] = yield* sql<{ readonly id: string }>`
    select id from arrivals where title = ${title}
  `;
  yield* setSorted(added?.id ?? "", sorted);
});

const Queued = Schema.fromJsonString(
  Schema.Struct({
    content: Schema.Array(Schema.Struct({ text: Schema.String })),
    arrivals: Schema.Struct({
      told: Schema.Array(Schema.Struct({ text: Schema.String })),
      new: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
    }),
  }),
);

const runs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql<{ readonly threadId: string; readonly data: string }>`
    select thread_id as threadId, data from queue order by seq
  `;

  return yield* Effect.forEach(all, ({ threadId, data }) =>
    Effect.map(Schema.decodeUnknownEffect(Queued)(data), ({ content, arrivals }) => ({
      threadId,
      asked: content[0]?.text ?? "",
      told: arrivals.told.map(({ text }) => text),
      titles: arrivals.new.map(({ title }) => title),
    })),
  );
});

const finish = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [run] = yield* runs;
  const threadId = run?.threadId ?? "";

  yield* sql`delete from queue`;
  yield* says(threadId);

  return threadId;
});

it.live("looks at everything waiting once something is due, and only reads", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("sale", "noise");
    yield* arrives("parcel", "later");
    expect(yield* runDue()).toEqual(Option.some(at("2026-12-20T13:00")));

    yield* TestClock.adjust("1 minute");
    yield* arrives("lease", "soon");
    expect(yield* runDue()).toEqual(Option.some(at("2026-12-20T09:11")));
    expect(yield* runs).toEqual([]);

    yield* TestClock.adjust("10 minutes");
    yield* runDue();
    yield* runDue();
    const [run, ...others] = yield* runs;
    expect(others).toEqual([]);
    expect(run?.titles).toEqual(["parcel", "lease"]);
    expect(run?.told).toEqual([]);
    expect(run?.asked).toMatch(/^Something new came in for automation /);
    expect(run?.asked).toContain("they can ask you to stop");
    expect(yield* onlyReads(run?.threadId ?? "")).toBe(true);
    expect(yield* startedByArrivals(run?.threadId ?? "")).toBe(true);
    expect(yield* startedByArrivals(main)).toBe(false);

    yield* finish;
    yield* TestClock.adjust("5 hours");
    expect(yield* runDue()).toEqual(Option.none());
    expect(yield* runs).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("introduces itself until it has told them something, and knows what it told them", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("one", "soon");
    yield* TestClock.adjust("10 minutes");
    yield* runDue();
    yield* finish;

    yield* arrives("two", "soon");
    yield* TestClock.adjust("10 minutes");
    yield* runDue();
    expect((yield* runs)[0]?.asked).toContain("they can ask you to stop");
    yield* sendFromRun((yield* runs)[0]?.threadId ?? "", "call", "Your lease ends soon.");
    yield* finish;

    yield* arrives("three", "soon");
    yield* TestClock.adjust("10 minutes");
    yield* runDue();
    const [run] = yield* runs;
    expect(run?.asked).not.toContain("they can ask you to stop");
    expect(run?.told).toEqual(["Your lease ends soon."]);
  }).pipe(Effect.provide(Services)),
);

it.live("looks again at the next time when a look fails, but not at once", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("lease", "soon");
    yield* TestClock.adjust("10 minutes");
    yield* runDue();
    yield* recordFailure(yield* finish);

    expect(yield* runDue()).toEqual(Option.some(at("2026-12-20T13:00")));
    expect(yield* runs).toEqual([]);
    yield* TestClock.adjust("4 hours");
    yield* runDue();
    expect((yield* runs)[0]?.titles).toEqual(["lease"]);
  }).pipe(Effect.provide(Services)),
);

it.live("writes to the private chat the owner used last, never a group", () =>
  Effect.gen(function* () {
    yield* start;
    const direct = yield* linkedTo("private");
    const group = yield* linkedTo("shared");
    yield* says(direct);
    yield* says(group);
    yield* says(side);
    expect(yield* latestPrivateThread()).toBe(direct);

    yield* arrives("lease", "soon");
    yield* TestClock.adjust("10 minutes");
    yield* runDue();
    expect((yield* keptAutomations()).map(({ threadId }) => threadId)).toEqual([direct]);
  }).pipe(Effect.provide(Services)),
);

it.live("has Telegram open no links in what it says about them", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    const { id, threadId } = yield* threadFor("telegram", "42", "private");
    const [made] = yield* keptAutomations();

    for (const automationId of [made?.id, randomUUID()]) {
      yield* sql`insert into events ${sql.insert({
        id: randomUUID(),
        thread_id: threadId,
        type: "sent",
        data: JSON.stringify({
          automationId,
          name: "New",
          content: [{ type: "text", text: "Hi" }],
        }),
        created_at: 0,
      })}`;
    }
    const replies = yield* unsentReplies(id, 0);

    expect(replies.map((reply) => reply.kind === "reply" && reply.previews)).toEqual([false, true]);
  }).pipe(Effect.provide(Services)),
);

it.live("lets the owner say what to leave out or pause it, but not time or delete it", () =>
  Effect.gen(function* () {
    yield* start;
    const direct = yield* linkedTo("private");
    yield* says(direct);
    const [made] = yield* listScheduled(direct);
    const id = made?.id ?? "";
    expect(yield* described(yield* listScheduled(direct), false)).toEqual([
      expect.stringMatching(
        /: What's new, for new email and calendar changes, as they come in, made by you\. Instructions: Go through/,
      ),
    ]);
    expect(yield* upcomingHere(main)).toEqual([]);

    yield* TestClock.adjust("1 minute");
    yield* updateAutomation(direct, id, { instructions: "Leave out builds." });
    yield* setUpForArrivals();
    expect((yield* listScheduled(direct))[0]?.instructions).toBe("Leave out builds.");

    const timed = yield* Effect.flip(updateAutomation(direct, id, { at: "2026-12-25T09:00" }));
    expect(String(timed)).toContain("CantAutomate");
    const deleted = yield* Effect.flip(deleteScheduled(direct, id));
    expect(String(deleted)).toContain("CantAutomate");

    yield* arrives("lease", "soon");
    yield* updateAutomation(direct, id, { paused: true });
    yield* TestClock.adjust("10 minutes");
    expect(yield* runDue()).toEqual(Option.none());
    expect(yield* upcomingHere(main)).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("looks at nothing while the owner has it off", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    yield* arrives("lease", "soon");
    yield* sql`insert into settings (key, value, changed_at) values ('schedule.unasked', 'false', 0)`;
    yield* TestClock.adjust("10 minutes");

    expect(yield* runDue()).toEqual(Option.none());
    expect(yield* runs).toEqual([]);
  }).pipe(Effect.provide(Services)),
);
