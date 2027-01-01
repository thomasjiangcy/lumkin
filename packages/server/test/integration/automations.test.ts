import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, DateTime, Duration, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { keptAutomations, pause, save, Trigger, updateReminder } from "#automations/automations.ts";
import { described } from "#automations/described.ts";
import { RunAutomations, runDue } from "#automations/runs.ts";
import { sendFromRun } from "#automations/messages.ts";
import { Database } from "#database/database.ts";
import { nowBlocked } from "#external/blocking.ts";
import { nameGroup, recordSent, setBlocked, threadFor } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { addInput } from "./queueing.ts";
import { logged } from "./logged.ts";
import { nextOnTelegram } from "../next-on-telegram.ts";
import { ownerId } from "#people.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { kindOf } from "#thread/kind.ts";
import { waitingInputs } from "#thread/queue.ts";
import { mainThread, readThread, startThread, startThreadOn } from "#thread/threads.ts";
import { runIteration } from "#thread/worker.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import {
  inNewDataDirectory,
  NewDatabase,
  NewWorkspace,
  NothingConnected,
  owner,
  side,
} from "./new-database.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const automation = (
  instructions: string,
  start: number,
  state: { readonly enabled?: boolean; readonly deleted?: boolean; readonly home?: string } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = randomUUID();
    yield* sql`
      insert into automations ${sql.insert({
        id,
        thread_id: state.home ?? (yield* mainThread()),
        name: "Reminder",
        instructions,
        trigger: Schema.encodeSync(Schema.fromJsonString(Trigger))({ kind: "time", start }),
        enabled_at: state.enabled === false ? null : 0,
        deleted_at: state.deleted === true ? 0 : null,
        created_at: 0,
        changed_at: 0,
      })}
    `;

    return id;
  });

const runs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<{
    readonly automationId: string;
    readonly threadId: string;
    readonly dueAt: number;
  }>`
    select automation_id as automationId, thread_id as threadId, due_at as dueAt
    from automation_runs order by rowid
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

    const threadId = run?.threadId ?? "";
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
  }).pipe(
    Effect.scoped,
    Effect.provide([
      NewDatabase,
      NewWorkspace,
      NothingConnected,
      toListeners,
      inProcess,
      TestClock.layer(),
    ]),
  ),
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
  }).pipe(
    Effect.provide([NewDatabase, NothingConnected, toListeners, inProcess, TestClock.layer()]),
  ),
);

const reminder = Effect.fnUntraced(function* (
  message: string,
  trigger: typeof Trigger.Type,
  { home, createdAt = 0 }: { readonly home?: string; readonly createdAt?: number } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const id = randomUUID();

  yield* sql`
    insert into automations ${sql.insert({
      id,
      thread_id: home ?? (yield* mainThread()),
      message,
      trigger: Schema.encodeSync(Schema.fromJsonString(Trigger))(trigger),
      enabled_at: at("2026-12-01T09:00:00Z"),
      created_at: createdAt,
      changed_at: createdAt,
    })}
  `;

  return id;
});

const notices = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly threadId: string; readonly text: string }>`
    select thread_id as threadId, data ->> '$.content[0].text' as text from queue
    where kind = 'notice' order by seq
  `;

  return rows.map(({ threadId, text }) => [threadId, text]);
});

const tooLong = {
  kind: "repeat",
  start: "2026-12-01T09:00",
  rule: "FREQ=MINUTELY;COUNT=20000",
} as const;

it.live(
  "sends every other reminder when one can't be worked out, pauses that one and says so",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const home = yield* mainThread();

      yield* TestClock.setTime(at("2026-12-21T09:00:00Z"));
      yield* reminder("Call Mum", { kind: "time", start: at("2026-12-21T08:58:00Z") });
      const stuck = yield* reminder("Stretch", tooLong, { createdAt: 1 });
      yield* reminder(
        "Take the medicine",
        { kind: "time", start: at("2026-12-21T08:59:00Z") },
        { createdAt: 2 },
      );
      expect(yield* described(yield* keptAutomations(), false)).toContainEqual(
        expect.stringContaining("can't be worked out"),
      );

      yield* runDue();
      yield* runDue();

      expect(yield* notices).toEqual([
        [home, "Call Mum"],
        [home, expect.stringContaining("Stretch")],
        [home, "Take the medicine"],
      ]);
      expect(yield* sql`select id from automations where enabled_at is null`).toEqual([
        { id: stuck },
      ]);
    }).pipe(
      Effect.provide([NewDatabase, NothingConnected, toListeners, inProcess, TestClock.layer()]),
    ),
);

it.live("pauses what a group has scheduled while Lumkin is out of it, and sends nothing late", () =>
  Effect.gen(function* () {
    const home = yield* mainThread();
    const { id, threadId } = yield* threadFor("telegram", "-5", "shared");
    const daily = { kind: "repeat", start: "2026-12-20T10:00", rule: "FREQ=DAILY" } as const;

    yield* nameGroup(id, "The Lims");
    yield* TestClock.setTime(at("2026-12-21T09:00:00Z"));
    yield* reminder("Bins", daily, { home: threadId });
    yield* runDue();
    expect(yield* notices).toEqual([[threadId, "Bins"]]);

    yield* nowBlocked("telegram", "-5", true);
    yield* nowBlocked("telegram", "-5", true);
    yield* TestClock.adjust("3 days");
    yield* runDue();
    expect(yield* notices).toEqual([
      [threadId, "Bins"],
      [home, expect.stringContaining("The Lims")],
    ]);

    yield* nowBlocked("telegram", "-5", false);
    yield* runDue();
    expect(yield* notices).toHaveLength(2);
    yield* TestClock.adjust("1 day");
    yield* runDue();
    expect((yield* notices).at(2)).toEqual([threadId, "Bins"]);
    expect(yield* notices).toHaveLength(3);

    yield* threadFor("telegram", "-6", "shared");
    yield* nowBlocked("telegram", "-6", true);
    expect(yield* notices).toHaveLength(3);
  }).pipe(
    Effect.provide([NewDatabase, NothingConnected, toListeners, inProcess, TestClock.layer()]),
  ),
);

it.live("keeps a reminder off when it's switched off while it's being changed", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threadId = yield* mainThread();
    const start = (yield* Clock.currentTimeMillis) + Duration.toMillis("1 day");
    const remind = save(
      threadId,
      { name: null, instructions: null, message: "Old." },
      { kind: "time", start },
    );

    yield* logged(threadId, "input", {
      queueId: randomUUID(),
      authorId: yield* ownerId(),
      content: [{ type: "text", text: "Change it." }],
    });
    yield* Effect.repeat(remind, { times: 200 });
    const { id } = yield* remind;
    yield* Effect.all(
      [updateReminder(threadId, id, { message: "New." }), pause({ id, enabledAt: null })],
      { concurrency: "unbounded" },
    );

    expect(yield* sql`select message, enabled_at from automations where id = ${id}`).toEqual([
      { message: "New.", enabled_at: null },
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("never changes or removes a deleted automation", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const kept = yield* automation("Kept.", 0);
    const deleted = yield* automation("Deleted.", 0, { deleted: true });

    yield* sql`update automations set enabled_at = null where id = ${kept}`;
    yield* Effect.flip(sql`update automations set deleted_at = null where id = ${deleted}`);
    yield* Effect.flip(sql`update automations set enabled_at = 5 where id = ${deleted}`);
    yield* Effect.flip(sql`update automations set thread_id = ${side} where id = ${kept}`);
    yield* Effect.flip(sql`delete from automations`);

    expect(
      yield* sql`select id, enabled_at as enabledAt, deleted_at as deletedAt from automations order by rowid`,
    ).toEqual([
      { id: kept, enabledAt: null, deletedAt: null },
      { id: deleted, enabledAt: 0, deletedAt: 0 },
    ]);
  }).pipe(Effect.provide(NewDatabase)),
);

let due = 0;
const runOf = (automationId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threadId = yield* startThread();

    yield* sql`insert into automation_runs ${sql.insert({
      id: randomUUID(),
      automation_id: automationId,
      thread_id: threadId,
      due_at: ++due,
      created_at: 0,
    })}`;

    return threadId;
  });

const claimed = Effect.flatMap(claimThread(), Effect.fromOption);

const neverSteps = () => Effect.die(new Error("The model was called"));

const inMain = Effect.map(Effect.flatMap(mainThread(), readEvents), (events) =>
  events.map((event) => (event.type === "sent" ? event.data.content[0]?.text : event.type)),
);

const Services = Layer.mergeAll(
  inNewDataDirectory(Layer.merge(Database, LocalFiles.layer)),
  NothingConnected,
  toListeners,
  inProcess,
  NewWorkspace,
);

const saysAt = Effect.fnUntraced(function* (
  threadId: string,
  text: string,
  receivedAt: number,
  { authorName, forwardedFrom }: { authorName?: string; forwardedFrom?: string } = {},
) {
  yield* addInput({
    threadId,
    data: {
      authorId: owner,
      ...(authorName === undefined ? {} : { authorName }),
      ...(forwardedFrom === undefined ? {} : { forwardedFrom }),
      receivedAt,
      content: [{ type: "text", text }],
    },
  });
  const claim = yield* claimed;
  yield* runIteration(claim, () => Effect.succeed("done" as const));
  yield* releaseClaim(claim);
});

const recentFor = (automationId: string) =>
  Effect.gen(function* () {
    const run = (yield* runs).findLast((run) => run.automationId === automationId);
    const [input] = yield* waitingInputs(run?.threadId ?? "");

    return input?.kind === "automation" ? input.data.recent : undefined;
  });

it.live("shows a run what was said last where it was set up, and nowhere else", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at("2026-12-21T09:00:00Z"));
    const id = yield* automation("Find out if Rosie's opens.", 0, { home: side });
    const repeating = yield* automation("Say the weather.", 0, { home: side, enabled: false });

    const earlier = yield* runOf(repeating);
    yield* saysAt(earlier, "It's time.", 0);
    yield* sendFromRun(earlier, "call-1", "Sunny.");
    const claim = yield* claimed;
    yield* runIteration(claim, neverSteps);
    yield* releaseClaim(claim);
    yield* saysAt(yield* mainThread(), "Not for the group.", 1);
    yield* saysAt(side, "Dad wants the almond cake.", 2, {
      authorName: "Mia",
      forwardedFrom: "Dan",
    });
    yield* saysAt(side, "I'll get it.", 3);

    const sql = yield* SqlClient.SqlClient;
    yield* sql`update automations set enabled_at = -1 where id = ${id}`;
    yield* runDue();
    expect(yield* recentFor(id)).toEqual([
      { at: expect.any(Number), from: "Lumkin", text: "Sunny." },
      { at: 2, from: "Mia", forwardedFrom: "Dan", text: "Dad wants the almond cake." },
      { at: 3, from: "The owner", text: "I'll get it." },
    ]);

    yield* Effect.forEach(Array.from({ length: 35 }).keys(), (index) =>
      saysAt(side, `Message ${index}`, 10 + index),
    );
    yield* sql`update automations set enabled_at = 1, trigger = ${Schema.encodeSync(
      Schema.fromJsonString(Trigger),
    )({ kind: "time", start: at("2026-12-21T08:00:00Z") })} where id = ${repeating}`;
    yield* runDue();
    const recent = (yield* recentFor(repeating))?.map(({ text }) => text);
    expect(recent).toHaveLength(31);
    expect(recent?.slice(0, 2)).toEqual(["Sunny.", "Message 5"]);
    expect(recent?.at(-1)).toBe("Message 34");
  }).pipe(Effect.provide([Services, TestClock.layer()])),
);

it.live(
  "delivers each message once, without calling the model, however often it's sent again",
  () =>
    Effect.gen(function* () {
      const run = yield* runOf(yield* automation("Remind me.", 0));

      yield* sendFromRun(run, "call-1", "Call Mum.");
      yield* sendFromRun(run, "call-1", "Call Mum.");
      yield* sendFromRun(run, "call-2", "Then Dad.");

      const claim = yield* claimed;
      expect(claim.threadId).toBe(yield* mainThread());
      yield* runIteration(claim, neverSteps);
      yield* releaseClaim(claim);
      expect(yield* inMain).toEqual(["Call Mum.", "Then Dad.", "turn-finished"]);

      yield* sendFromRun(run, "call-1", "Call Mum.");
      expect(yield* claimThread()).toMatchObject({ _tag: "None" });
      expect(yield* inMain).toHaveLength(3);
    }).pipe(Effect.provide(Services)),
);

it.live("holds a message back until the turn it would land in is over", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();
    const run = yield* runOf(yield* automation("Remind me.", 0));

    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Hi." }] },
    });
    const claim = yield* claimed;
    yield* runIteration(claim, () =>
      Effect.as(sendFromRun(run, "call-1", "Call Mum."), "continue" as const),
    );
    yield* runIteration(claim, () => Effect.succeed("done" as const));
    expect(yield* inMain).toEqual(["input", "turn-finished"]);

    yield* runIteration(claim, neverSteps);
    expect(yield* inMain).toEqual(["input", "turn-finished", "Call Mum.", "turn-finished"]);
  }).pipe(Effect.provide(Services)),
);

it.live("shows the model a message that came just before the owner wrote", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();
    const run = yield* runOf(yield* automation("Remind me.", 0));
    const seen: Array<ReadonlyArray<unknown>> = [];

    yield* sendFromRun(run, "call-1", "Call Mum.");
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Why?" }] },
    });
    yield* runIteration(yield* claimed, () =>
      Effect.as(
        Effect.map(inMain, (events) => seen.push(events)),
        "done" as const,
      ),
    );

    expect(seen).toEqual([["Call Mum.", "input"]]);
    expect(yield* inMain).toEqual(["Call Mum.", "input", "turn-finished"]);
  }).pipe(Effect.provide(Services)),
);

it.live("sends nothing that's empty, from a deleted automation, or to a chat it can't reach", () =>
  Effect.gen(function* () {
    const group = yield* threadFor("telegram", "-100", "shared");
    const run = yield* runOf(yield* automation("Remind me.", 0));
    const deleted = yield* runOf(yield* automation("Deleted.", 0, { deleted: true }));
    const blocked = yield* runOf(yield* automation("Bins.", 0, { home: group.threadId }));
    yield* setBlocked("telegram", "-100", true);

    const why = (threadId: string, text = "Hello.") =>
      sendFromRun(threadId, "call-1", text).pipe(
        Effect.flip,
        Effect.map((error) => (error._tag === "CantSend" ? error.why : error)),
      );

    expect(yield* why(run, " \n")).toBe("There's no text to send.");
    expect(yield* why(yield* mainThread())).toBe(
      "thread__send_message works only in an automation's run.",
    );
    expect(yield* why(deleted)).toBe("This automation was deleted, so nothing was sent.");
    expect(yield* why(blocked)).toMatch(/^You can't message that chat anymore/);
    expect(yield* claimThread()).toMatchObject({ _tag: "None" });
  }).pipe(Effect.provide(Services)),
);

it.live("gives a group's automation the group's kind, and the owner's its own", () =>
  Effect.gen(function* () {
    const group = yield* threadFor("telegram", "-100", "shared");
    const own = yield* threadFor("telegram", "42", "private");
    const kindIn = (home: string) =>
      automation("Remind us.", 0, { home }).pipe(Effect.flatMap(runOf), Effect.flatMap(kindOf));

    expect(yield* kindIn(group.threadId)).toBe("shared-automation");
    expect(yield* kindIn(own.threadId)).toBe("automation");
    expect(yield* kindIn(yield* mainThread())).toBe("automation");
  }).pipe(Effect.provide(Services)),
);

it.live("goes out on Telegram once, in just its own words, when that's where it was set up", () =>
  Effect.gen(function* () {
    const { id, threadId } = yield* threadFor("telegram", "-100", "shared");
    const run = yield* runOf(yield* automation("Bins.", 0, { home: threadId }));

    yield* sendFromRun(run, "call-1", "Bins go **out** today.");
    expect(yield* nextOnTelegram(threadId)).toMatchObject({ _tag: "None" });
    yield* runIteration(yield* claimed, neverSteps);

    const next = yield* Effect.flatMap(nextOnTelegram(threadId), Effect.fromOption);
    expect(next).toMatchObject({
      kind: "reply",
      externalId: "-100",
      part: { html: "Bins go <b>out</b> today." },
    });

    yield* recordSent({ externalThreadId: id, externalId: "7", eventId: next.eventId, part: 0 });
    expect(yield* nextOnTelegram(threadId)).toMatchObject({ _tag: "None" });
  }).pipe(Effect.provide(Services)),
);

it.live("can be answered in a thread, and counts as unread in one it was sent to", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();
    const first = yield* runOf(yield* automation("Remind me.", 0));

    yield* sendFromRun(first, "call-1", "Call Mum.");
    const claim = yield* claimed;
    yield* runIteration(claim, neverSteps);
    yield* releaseClaim(claim);
    const [sent] = yield* readEvents(main);
    const thread = yield* startThreadOn(sent?.id ?? "");
    const second = yield* runOf(yield* automation("And here.", 0, { home: thread }));

    yield* sendFromRun(second, "call-1", "Dad too.");
    yield* runIteration(yield* claimed, neverSteps);

    expect((yield* readThread(main)).threads).toMatchObject([
      { id: thread, replies: 1, latest: "Dad too.", unread: true, working: false },
    ]);
  }).pipe(Effect.provide(Services)),
);

const outOfPlan = {
  message: "You've hit your limit.",
  reason: "QuotaExhaustedError",
  resetAt: 5,
  provider: "claude_plan" as const,
};

const failing = (runThreadId: string, error?: typeof outOfPlan) =>
  Effect.gen(function* () {
    yield* addInput({
      threadId: runThreadId,
      data: { authorId: owner, content: [{ type: "text", text: "It's time." }] },
    });
    const claim = yield* claimed;
    expect(claim.threadId).toBe(runThreadId);
    yield* runIteration(claim, (claim) =>
      Effect.as(
        error === undefined
          ? Effect.void
          : appendEvent(claim, {
              type: "model-responded",
              data: {
                api: "claude-code",
                provider: "anthropic",
                model: "m",
                content: [],
                usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                stopReason: "error",
                error,
              },
            }),
        "failed" as const,
      ),
    );
    yield* releaseClaim(claim);
  });

it.live("says where it was set up that a run failed and why, once, after what it sent", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();
    const id = yield* automation("Remind me.", 0);
    const run = yield* runOf(id);

    yield* sendFromRun(run, "call-1", "Call Mum.");
    const early = yield* claimed;
    yield* runIteration(early, neverSteps);
    yield* releaseClaim(early);
    yield* failing(run, outOfPlan);

    const claim = yield* claimed;
    expect(claim.threadId).toBe(main);
    yield* runIteration(claim, neverSteps);
    yield* releaseClaim(claim);

    expect(yield* inMain).toEqual(["Call Mum.", "turn-finished", "run-failed", "turn-finished"]);
    expect((yield* readEvents(main))[2]?.data).toEqual({
      automationId: id,
      name: "Reminder",
      runThreadId: run,
      error: outOfPlan,
    });
    expect(yield* claimThread()).toMatchObject({ _tag: "None" });
  }).pipe(Effect.provide(Services)),
);

it.live("holds a failure back until the turn it would land in is over", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();
    const run = yield* runOf(yield* automation("Remind me.", 0));

    yield* failing(run);
    yield* addInput({
      threadId: main,
      data: { authorId: owner, content: [{ type: "text", text: "Hi." }] },
    });
    const claim = yield* claimed;
    yield* runIteration(claim, () => Effect.succeed("continue" as const));
    const second = yield* runOf(yield* automation("And this.", 0));
    yield* releaseClaim(claim);
    yield* addInput({
      threadId: second,
      data: { authorId: owner, content: [{ type: "text", text: "It's time." }] },
    });
    expect(yield* inMain).toEqual(["run-failed", "input"]);

    const next = yield* claimed;
    const other = yield* claimed;
    const [inHome, inRun] = next.threadId === main ? [next, other] : [other, next];
    yield* runIteration(inRun, () => Effect.succeed("failed" as const));
    yield* runIteration(inHome, () => Effect.succeed("done" as const));
    expect(yield* inMain).toEqual(["run-failed", "input", "turn-finished"]);
    yield* runIteration(inHome, neverSteps);
    expect((yield* inMain).slice(3)).toEqual(["run-failed", "turn-finished"]);
  }).pipe(Effect.provide(Services)),
);

it.live("says nothing when a deleted one fails, or a turn that isn't a run's", () =>
  Effect.gen(function* () {
    const main = yield* mainThread();

    yield* failing(yield* runOf(yield* automation("Deleted.", 0, { deleted: true })));
    yield* failing(main);

    expect(yield* claimThread()).toMatchObject({ _tag: "None" });
    expect(yield* inMain).toEqual(["input", "turn-finished"]);
  }).pipe(Effect.provide(Services)),
);

it.live("goes out on Telegram by name when a run fails", () =>
  Effect.gen(function* () {
    const { id, threadId } = yield* threadFor("telegram", "-100", "shared");

    yield* failing(yield* runOf(yield* automation("Bins.", 0, { home: threadId })), outOfPlan);
    yield* runIteration(yield* claimed, neverSteps);

    const next = yield* Effect.flatMap(nextOnTelegram(threadId), Effect.fromOption);
    expect(next).toMatchObject({ kind: "failed", name: "Reminder", why: outOfPlan });
    yield* recordSent({ externalThreadId: id, externalId: "7", eventId: next.eventId, part: 0 });
    expect(yield* nextOnTelegram(threadId)).toMatchObject({ _tag: "None" });
  }).pipe(Effect.provide(Services)),
);

it.live("goes out on Telegram as just its words when it's a reminder", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { threadId } = yield* threadFor("telegram", "-100", "shared");
    yield* sql`insert into automations ${sql.insert({
      id: randomUUID(),
      thread_id: threadId,
      message: "Bins go **out** today.",
      trigger: JSON.stringify({ kind: "time", start: 1 }),
      enabled_at: 0,
      created_at: 0,
      changed_at: 0,
    })}`;

    yield* runDue();
    yield* runIteration(yield* claimed, neverSteps);
    expect(yield* Effect.flatMap(nextOnTelegram(threadId), Effect.fromOption)).toMatchObject({
      kind: "reply",
      part: { html: "Bins go <b>out</b> today." },
    });
  }).pipe(Effect.provide(Services)),
);
