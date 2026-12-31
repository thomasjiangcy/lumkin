import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { RunAutomations, runDue } from "#automations/runs.ts";
import { Control } from "#control/control.ts";
import { nameGroup, threadFor } from "#external/threads.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { ownerId, personFor } from "#people.ts";
import { guessTimeZone } from "#settings.ts";
import * as LocalFiles from "#files/local.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { runIteration } from "#thread/worker.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { waitingInputs } from "#thread/queue.ts";
import { mainThread } from "#thread/threads.ts";
import { inProcess } from "#thread/wakeup.ts";
import {
  createAutomation,
  createReminder,
  deleteScheduled,
  listScheduled,
  updateAutomation,
  updateReminder,
} from "#tools/automations.ts";
import { toListeners, Updates } from "#updates.ts";
import { addInput, takeInputs } from "./queueing.ts";
import { NewDatabase, NewWorkspace, nothing, NothingConnected } from "./new-database.ts";
import { rowId, withRowNumbers } from "./row-numbers.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

const start = Effect.gen(function* () {
  yield* TestClock.setTime(at("2026-12-22T07:00:00Z"));
  yield* guessTimeZone("Asia/Tokyo");
});

const says = (threadId: string, authorId: string) =>
  Effect.gen(function* () {
    yield* addInput({ threadId, data: { authorId, content: [{ type: "text", text: "Hi." }] } });
    const claim = yield* Effect.flatMap(claimThread(), Effect.fromOption);
    yield* takeInputs(claim);
    yield* releaseClaim(claim);
  });

const ownerSays = (threadId: string) => Effect.flatMap(ownerId(), (owner) => says(threadId, owner));

const said = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("");

const shown = <E, R>(ran: Effect.Effect<typeof Content.Type, E, R>) =>
  Effect.flatMap(ran, (content) => withRowNumbers(said(content)));

type Numbered<Given> = Omit<Given, "id"> & { readonly id: number };

const context = (threadId: string) => ({ threadId, callId: "call" });
type Given = Parameters<typeof createAutomation.run>[0];
const create = (
  threadId: string,
  { read_only = false, ...given }: Omit<Given, "read_only"> & Partial<Pick<Given, "read_only">>,
) =>
  Effect.andThen(
    TestClock.adjust("1 millis"),
    shown(createAutomation.run({ read_only, ...given }, context(threadId))),
  );
const list = (threadId: string) => shown(listScheduled.run({}, context(threadId)));
const change = (
  threadId: string,
  { id, ...given }: Numbered<Parameters<typeof updateAutomation.run>[0]>,
) =>
  Effect.flatMap(rowId("automations", id), (id) =>
    shown(updateAutomation.run({ id, ...given }, context(threadId))),
  );
const remove = (threadId: string, id: number) =>
  Effect.flatMap(rowId("automations", id), (id) =>
    shown(deleteScheduled.run({ id }, context(threadId))),
  );

const why = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.flatMap(Effect.flip(effect), (error) =>
    withRowNumbers(error instanceof Error && error.message !== "" ? error.message : String(error)),
  );

const bins = {
  name: "Bins reminder",
  instructions: "Say the bins go out today.",
  at: "2026-12-25T09:00",
};

const Services = Layer.mergeAll(
  NewDatabase,
  NewWorkspace,
  NothingConnected,
  toListeners,
  inProcess,
  TestClock.layer(),
);

it.live("sets something up at a time where the owner is, then lists, changes and deletes it", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);

    expect(yield* list(main)).toBe("Nothing's set up.");
    expect(yield* create(main, bins)).toBe(
      "Bins reminder is set for 2026-12-25T09:00:00.000+09:00[Asia/Tokyo]. Its id is 1.",
    );
    expect(yield* list(main)).toBe(
      "1: Bins reminder, for 2026-12-25T09:00:00.000+09:00[Asia/Tokyo], set up in main. Instructions: Say the bins go out today.",
    );

    expect(yield* change(main, { id: 1, name: "Rubbish", at: "2026-12-26T08:30" })).toBe(
      "Rubbish is set for 2026-12-26T08:30:00.000+09:00[Asia/Tokyo].",
    );
    expect(yield* change(main, { id: 1, paused: true })).toBe("Rubbish is paused.");
    expect(yield* list(main)).toContain("1: Rubbish, paused, was for 2026-12-26T08:30");
    expect(yield* change(main, { id: 1, paused: false })).toContain("Rubbish is set for");

    expect(yield* remove(main, 1)).toBe("Rubbish is deleted.");
    expect(yield* list(main)).toBe("Nothing's set up.");
    expect(yield* why(remove(main, 1))).toBe(
      "There's nothing set up with the id 1 here. There's nothing.",
    );
  }).pipe(Effect.provide(Services)),
);

it.live("keeps what it may use as it was set up, and says which only read", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);

    yield* create(main, { ...bins, read_only: true });
    yield* create(main, { ...bins, name: "Rubbish" });
    expect(yield* list(main)).toMatch(
      /^1: Bins reminder, for \S+, read only, set up in main\..*\n2: Rubbish, for \S+, set up in main\./,
    );

    yield* change(main, { id: 1, name: "Bins" });
    yield* Effect.flip(sql`update automations set read_only = 0`);
    expect(yield* sql`select name, read_only as readOnly from automations order by rowid`).toEqual([
      { name: "Bins", readOnly: 1 },
      { name: "Rubbish", readOnly: 0 },
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("turns down a time that isn't one, or has passed, and asks where the owner is", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(at("2026-12-22T07:00:00Z"));
    const main = yield* mainThread();
    yield* ownerSays(main);
    const refused = (time: string) => why(create(main, { ...bins, at: time }));

    expect(yield* refused("2026-12-25T09:00")).toContain("Ask them where they're based");
    yield* guessTimeZone("Asia/Tokyo");
    expect(yield* refused("2026-12-22T15:59")).toContain("has passed");
    expect(yield* refused("2026-02-30T09:00")).toContain("isn't a time in Asia/Tokyo");
    expect(yield* refused("tomorrow")).toContain("isn't a time in Asia/Tokyo");
    expect(yield* refused("2026-12-25T09:00:00Z")).toContain("isn't a time in Asia/Tokyo");
    expect(yield* list(main)).toBe("Nothing's set up.");
  }).pipe(Effect.provide(Services)),
);

it.live("keeps a group's to the group and the owner, and shows them all in main", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    const group = yield* threadFor("telegram", "-100", "shared");
    const own = yield* threadFor("telegram", "42", "private");
    const guest = yield* personFor("telegram", "7", "Mei");
    yield* nameGroup(group.id, "Family");

    yield* says(group.threadId, guest);
    expect(yield* why(create(group.threadId, bins))).toContain(
      "Only people here who have a Lumkin",
    );
    expect(yield* why(list(group.threadId))).toContain("Only people here who have a Lumkin");
    yield* ownerSays(group.threadId);
    yield* create(group.threadId, bins);
    yield* ownerSays(own.threadId);
    yield* create(own.threadId, { ...bins, name: "Call Mum" });

    expect(yield* list(group.threadId)).toMatch(/^1: Bins reminder, for [^,]+\. Instructions/);
    expect(yield* list(own.threadId)).toMatch(/^2: Call Mum, for [^,]+\. Instructions/);
    yield* ownerSays(main);
    expect((yield* list(main)).split("\n")).toEqual([
      expect.stringContaining("in the group Family"),
      expect.stringContaining("in the owner's own telegram chat"),
    ]);

    expect(yield* why(remove(own.threadId, 1))).toContain("There's 2 (Call Mum)");
    yield* says(group.threadId, guest);
    expect(yield* why(change(group.threadId, { id: 1, paused: true }))).toContain(
      "Only people here who have a Lumkin",
    );
    expect(yield* why(remove(group.threadId, 1))).toContain("Only people here who have a Lumkin");
    yield* ownerSays(main);
    expect(yield* remove(main, 1)).toBe("Bins reminder is deleted.");
  }).pipe(Effect.provide(Services)),
);

it.live("lets someone in a group who has a Lumkin here set things up there, and nowhere else", () =>
  Effect.gen(function* () {
    const control = yield* Control;
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    const main = yield* mainThread();
    const group = yield* threadFor("telegram", "-100", "shared");
    const own = yield* threadFor("telegram", "42", "private");
    const mei = yield* personFor("telegram", "7", "Mei");
    const member = randomUUID();
    yield* nameGroup(group.id, "Family");
    yield* control`insert into members (id, created_at) values (${member}, 0)`;
    yield* control`
      insert into linked_accounts (provider, external_id, member_id, created_at)
      values ('telegram', '7', ${member}, 0)
    `;
    yield* ownerSays(group.threadId);
    yield* create(group.threadId, bins);

    yield* says(group.threadId, mei);
    yield* create(group.threadId, { ...bins, name: "Wedding" });
    expect((yield* list(group.threadId)).split("\n")).toEqual([
      expect.stringMatching(/^1: Bins reminder, for [^,]+\. Instructions/),
      expect.stringMatching(/^2: Wedding, for [^,]+, asked for by Mei\. Instructions/),
    ]);
    expect(yield* change(group.threadId, { id: 1, paused: true })).toBe("Bins reminder is paused.");
    expect(yield* remove(group.threadId, 1)).toBe("Bins reminder is deleted.");

    yield* says(own.threadId, mei);
    expect(yield* why(create(own.threadId, bins))).toContain("Only people here who have a Lumkin");
    yield* ownerSays(main);
    expect(yield* list(main)).toMatch(/^2: Wedding, .*in the group Family, asked for by Mei\./);

    yield* TestClock.setTime(at("2026-12-25T00:00:00Z"));
    yield* finishRuns;
    yield* runDue();
    const [run] = yield* sql<{ readonly threadId: string }>`
      select thread_id as threadId from automation_runs
    `;
    const [input] = yield* waitingInputs(run?.threadId ?? "");
    expect(input?.data.authorId).toBe(mei);
    yield* Effect.flip(sql`update automations set asked_by = null`);
  }).pipe(Effect.provide(Services)),
);

const settle = Effect.repeat(Effect.yieldNow, { times: 200 });

const instructionsRun = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* sql`select thread_id as threadId from automation_runs order by rowid`.pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ threadId: Schema.String }))),
    ),
  );

  return (yield* Effect.forEach(runs, ({ threadId }) => waitingInputs(threadId)))
    .flat()
    .map(({ data }) => said(data.content).split("\n").at(-1));
});

it.live("runs one set up or moved while Lumkin waits for a later one, when it's due", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* create(main, { ...bins, instructions: "Later." });
    yield* Layer.build(RunAutomations);
    yield* settle;

    yield* create(main, { ...bins, instructions: "Soon.", at: "2026-12-22T16:05" });
    yield* settle;
    yield* TestClock.adjust("4 minutes");
    yield* settle;
    expect(yield* instructionsRun).toEqual([]);
    yield* TestClock.adjust("1 minute");
    yield* settle;
    expect(yield* instructionsRun).toEqual(["Soon."]);

    yield* change(main, { id: 1, at: "2026-12-22T16:10" });
    yield* settle;
    yield* TestClock.adjust("5 minutes");
    yield* settle;
    expect(yield* instructionsRun).toEqual(["Soon.", "Later."]);
    expect(yield* list(main)).toBe("Nothing's set up.");
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("doesn't run what was paused when its time came, until it's given a new one", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* Layer.build(RunAutomations);
    yield* create(main, { ...bins, at: "2026-12-22T16:05" });
    yield* change(main, { id: 1, paused: true });
    yield* TestClock.adjust("10 minutes");
    yield* settle;
    expect(yield* instructionsRun).toEqual([]);

    expect(yield* why(change(main, { id: 1, paused: false }))).toContain("give a new one with at");
    yield* change(main, { id: 1, paused: false, at: "2026-12-22T16:20" });
    yield* settle;
    yield* TestClock.adjust("10 minutes");
    yield* settle;
    expect(yield* instructionsRun).toEqual([bins.instructions]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

const daily = { ...bins, at: "2026-12-23T09:00", repeats: "FREQ=DAILY" };

const finishRuns = Effect.gen(function* () {
  while (true) {
    const claim = yield* claimThread();

    if (claim._tag === "None") {
      return;
    }
    yield* takeInputs(claim.value);
    yield* appendEvent(claim.value, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(claim.value);
  }
});

const dueTimes = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* sql<{ readonly dueAt: number }>`
    select due_at as dueAt from automation_runs order by rowid
  `;

  return runs.map(({ dueAt }) => DateTime.formatIso(DateTime.makeUnsafe(dueAt)));
});

it.live("repeats, and says the next two times so a misheard one shows", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);

    expect(yield* create(main, daily)).toBe(
      "Bins reminder is set for 2026-12-23T09:00:00.000+09:00[Asia/Tokyo], then 2026-12-24T09:00:00.000+09:00[Asia/Tokyo]. Its id is 1.",
    );
    expect(yield* list(main)).toContain("repeats FREQ=DAILY from 2026-12-23T09:00, set up in main");
    expect(yield* why(create(main, { ...daily, repeats: "every day" }))).toBe(
      "Can't repeat by every day: it isn't an RRULE.",
    );

    expect(yield* change(main, { id: 1, repeats: "RRULE:FREQ=WEEKLY;BYDAY=MO" })).toContain(
      "set for 2026-12-28T09:00:00.000+09:00[Asia/Tokyo], then 2027-01-04",
    );
    expect(yield* change(main, { id: 1, repeats: "" })).toBe(
      "Bins reminder is set for 2026-12-28T09:00:00.000+09:00[Asia/Tokyo].",
    );
    expect(yield* change(main, { id: 1, repeats: "FREQ=DAILY;COUNT=2" })).toContain(
      "then 2026-12-29T09:00",
    );
  }).pipe(Effect.provide(Services)),
);

it.live("runs again each time, once for all it missed, and never beside itself", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* finishRuns;
    yield* create(main, daily);

    yield* TestClock.setTime(at("2026-12-23T00:00:00Z"));
    yield* runDue();
    yield* runDue();
    yield* finishRuns;
    expect(yield* dueTimes).toEqual(["2026-12-23T00:00:00.000Z"]);

    yield* TestClock.setTime(at("2026-12-27T05:00:00Z"));
    yield* runDue();
    expect(yield* dueTimes).toEqual(["2026-12-23T00:00:00.000Z", "2026-12-27T00:00:00.000Z"]);

    yield* TestClock.setTime(at("2026-12-28T00:00:00Z"));
    expect(yield* runDue()).toMatchObject({ value: at("2026-12-29T00:00:00Z") });
    expect(yield* dueTimes).toHaveLength(2);
    yield* finishRuns;
    yield* TestClock.setTime(at("2026-12-29T00:00:00Z"));
    yield* runDue();
    expect((yield* dueTimes).slice(2)).toEqual(["2026-12-29T00:00:00.000Z"]);
  }).pipe(Effect.provide(Services)),
);

it.live("skips what it missed while paused, or before it was moved", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* finishRuns;
    yield* create(main, daily);

    yield* change(main, { id: 1, paused: true });
    yield* TestClock.setTime(at("2026-12-25T05:00:00Z"));
    yield* runDue();
    expect(yield* change(main, { id: 1, paused: false })).toContain("set for 2026-12-26T09:00");
    yield* runDue();
    yield* change(main, { id: 1, repeats: "FREQ=HOURLY" });
    yield* runDue();
    expect(yield* dueTimes).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("follows the owner to another time zone", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* create(main, daily);
    yield* Layer.build(RunAutomations);
    yield* settle;

    const sql = yield* SqlClient.SqlClient;
    yield* sql`update settings set value = '"Asia/Singapore"' where key = 'locale.time_zone'`;
    yield* Effect.flatMap(Updates, ({ send }) => send({ type: "settings-changed" }));
    yield* settle;
    expect(yield* list(main)).toContain("for 2026-12-23T09:00:00.000+08:00[Asia/Singapore]");
    yield* TestClock.setTime(at("2026-12-23T00:59:00Z"));
    yield* settle;
    expect(yield* dueTimes).toEqual([]);
    yield* TestClock.adjust("1 minute");
    yield* settle;
    expect(yield* dueTimes).toEqual(["2026-12-23T01:00:00.000Z"]);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

const remind = (threadId: string, given: Parameters<typeof createReminder.run>[0]) =>
  Effect.andThen(TestClock.adjust("1 millis"), shown(createReminder.run(given, context(threadId))));
const changeReminder = (
  threadId: string,
  { id, ...given }: Numbered<Parameters<typeof updateReminder.run>[0]>,
) =>
  Effect.flatMap(rowId("automations", id), (id) =>
    shown(updateReminder.run({ id, ...given }, context(threadId))),
  );

const deliver = Effect.gen(function* () {
  while (true) {
    const claim = yield* claimThread();

    if (claim._tag === "None") {
      return;
    }
    yield* runIteration(claim.value, () => Effect.die(new Error("The model was called")));
    yield* releaseClaim(claim.value);
  }
});

const sentIn = (threadId: string) =>
  Effect.map(readEvents(threadId), (events) =>
    events.flatMap((event) => (event.type === "sent" ? [event.data] : [])),
  );

it.live("sends a reminder's words each time without the model or a thread of its own", () =>
  Effect.gen(function* () {
    yield* start;
    const sql = yield* SqlClient.SqlClient;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* finishRuns;
    const threads = yield* sql`select id from threads`;

    expect(
      yield* remind(main, {
        message: "Bins go out today.",
        at: "2026-12-23T09:00",
        repeats: "FREQ=DAILY",
      }),
    ).toBe(
      "The reminder is set for 2026-12-23T09:00:00.000+09:00[Asia/Tokyo], then 2026-12-24T09:00:00.000+09:00[Asia/Tokyo]. Its id is 1.",
    );
    expect(yield* list(main)).toContain(
      'repeats FREQ=DAILY from 2026-12-23T09:00, set up in main. Message: "Bins go out today."',
    );

    yield* TestClock.setTime(at("2026-12-23T00:00:00Z"));
    yield* runDue();
    yield* runDue();
    yield* deliver;
    yield* TestClock.setTime(at("2026-12-24T00:00:00Z"));
    expect(yield* runDue()).toMatchObject({ value: at("2026-12-25T00:00:00Z") });
    yield* deliver;

    const words = {
      automationId: yield* rowId("automations", 1),
      content: [{ type: "text", text: "Bins go out today." }],
    };
    expect(yield* sentIn(main)).toEqual([words, words]);
    expect(yield* sql`select id from threads`).toEqual(threads);
    expect((yield* readEvents(main)).at(-1)?.type).toBe(turnFinished);
  }).pipe(
    Effect.provide([Services, NewWorkspace, LocalFiles.layer.pipe(Layer.provide(NewDatabase))]),
  ),
);

it.live("changes and deletes reminders, and keeps them apart from work", () =>
  Effect.gen(function* () {
    yield* start;
    const main = yield* mainThread();
    yield* ownerSays(main);
    yield* remind(main, { message: "Bins.", at: "2026-12-25T09:00" });
    yield* create(main, bins);

    expect(yield* changeReminder(main, { id: 1, message: "Bins, blue ones too." })).toBe(
      "“Bins, blue ones too.” is set for 2026-12-25T09:00:00.000+09:00[Asia/Tokyo].",
    );
    expect(yield* changeReminder(main, { id: 1, paused: true })).toContain("is paused.");
    expect(yield* why(change(main, { id: 1, name: "x" }))).toContain(
      "so use schedule__update_reminder.",
    );
    expect(yield* why(changeReminder(main, { id: 2, message: "x" }))).toBe(
      "Bins reminder isn't a reminder, so use schedule__update_automation.",
    );
    expect(yield* why(changeReminder(main, { id: 9 }))).toBe(
      `There's nothing set up with the id ${nothing} here. There's 1 (“Bins, blue ones too.”), 2 (Bins reminder).`,
    );
    expect(yield* remove(main, 1)).toBe("“Bins, blue ones too.” is deleted.");

    yield* TestClock.setTime(at("2026-12-25T00:00:00Z"));
    yield* runDue();
    expect(yield* why(changeReminder(main, { id: 9 }))).toContain("There's nothing.");
    expect(yield* change(main, { id: 2, at: "2026-12-26T09:00" })).toContain("is set for");
    expect(yield* why(changeReminder(main, { id: 9 }))).toContain("There's 2 (Bins reminder).");
    expect(yield* list(main)).not.toContain("blue");
  }).pipe(Effect.provide(Services)),
);
