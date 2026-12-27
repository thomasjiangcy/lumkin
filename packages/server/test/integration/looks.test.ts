import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, DateTime, type Duration, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { addArrival, setSorted, type Sorted } from "#arrivals/arrivals.ts";
import {
  createAutomation,
  deleteScheduled,
  keptAutomations,
  listScheduled,
  onlyReads,
  updateAutomation,
} from "#automations/automations.ts";
import { described } from "#automations/described.ts";
import { recordFailure } from "#automations/failures.ts";
import { RunAutomations, runDue } from "#automations/runs.ts";
import { createEvent } from "#calendar/events.ts";
import { threadFor, unsentReplies } from "#external/threads.ts";
import { latestPrivateThread, lookIn, setUpLooks } from "#looks/looks.ts";
import { guessTimeZone } from "#settings.ts";
import { inProcess } from "#thread/wakeup.ts";
import { cancelLook, holdMessage, interrupt, lookAgain } from "#tools/looks.ts";
import { listScheduled as listTool } from "#tools/automations.ts";
import { threadChanged } from "#thread/events.ts";
import { toListeners } from "#updates.ts";
import { main, NewDatabase, OnlyOwnCalendars, owner, side } from "./new-database.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(`${iso}+09:00`));

const Services = OnlyOwnCalendars.pipe(
  Layer.provideMerge(Layer.mergeAll(NewDatabase, toListeners, inProcess, TestClock.layer())),
);

const start = Effect.gen(function* () {
  yield* TestClock.setTime(at("2026-12-20T09:00"));
  yield* guessTimeZone("Asia/Tokyo");
  yield* setUpLooks();
});

const linkedTo = (audience: "private" | "shared") =>
  Effect.map(threadFor("telegram", audience, audience), ({ threadId }) => threadId);

const logged = Effect.fnUntraced(function* (threadId: string, type: string, data: object) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`insert into events ${sql.insert({
    id: randomUUID(),
    thread_id: threadId,
    type,
    data: JSON.stringify(data),
    created_at: yield* Clock.currentTimeMillis,
  })}`;
});

const says = Effect.fnUntraced(function* (threadId: string, text = "Hi") {
  yield* logged(threadId, "input", {
    queueId: randomUUID(),
    authorId: owner,
    receivedAt: yield* Clock.currentTimeMillis,
    content: [{ type: "text", text }],
  });
  yield* logged(threadId, "turn-finished", { reason: "done" });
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
    arrivedAt: yield* Clock.currentTimeMillis,
  });
  const [added] = yield* sql<{ readonly id: string }>`
    select id from arrivals where title = ${title}
  `;
  yield* setSorted(added?.id ?? "", sorted);
});

const Queued = Schema.fromJsonString(
  Schema.Struct({
    content: Schema.Array(Schema.Struct({ text: Schema.String })),
    recent: Schema.optionalKey(Schema.Array(Schema.Struct({ text: Schema.String }))),
    arrivals: Schema.Struct({
      told: Schema.Array(Schema.Struct({ text: Schema.String })),
      new: Schema.Array(Schema.Struct({ title: Schema.String })),
    }),
  }),
);

const looking = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql<{ readonly threadId: string; readonly data: string }>`
    select thread_id as threadId, data from queue order by seq
  `;

  return yield* Effect.forEach(all, ({ threadId, data }) =>
    Effect.map(Schema.decodeUnknownEffect(Queued)(data), ({ content, arrivals, recent }) => ({
      threadId,
      asked: content[0]?.text ?? "",
      recent: (recent ?? []).map(({ text }) => text),
      told: arrivals.told.map(({ text }) => text),
      titles: arrivals.new.map(({ title }) => title),
    })),
  );
});

const theLook = Effect.gen(function* () {
  const [look, ...others] = yield* looking;

  expect(others).toEqual([]);

  return look ?? { threadId: "", asked: "", recent: [], told: [], titles: [] };
});

const finish = Effect.fnUntraced(function* (threadId: string, reason = "done") {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from queue`;
  yield* logged(threadId, "input", {
    queueId: randomUUID(),
    authorId: owner,
    automationId: randomUUID(),
    receivedAt: yield* Clock.currentTimeMillis,
    content: [{ type: "text", text: "It's time." }],
  });
  yield* logged(threadId, "turn-finished", { reason });
});

const lookAt = Effect.fnUntraced(function* (iso: string) {
  yield* TestClock.setTime(at(iso));
  yield* runDue();
  const look = yield* theLook;
  yield* finish(look.threadId);

  return look;
});

const nothingAt = Effect.fnUntraced(function* (iso: string) {
  yield* TestClock.setTime(at(iso));
  yield* runDue();
  expect(yield* looking).toEqual([]);
});

const using = (threadId: string) => ({ threadId, callId: randomUUID() });

it.live("looks at everything waiting once something urgent is due, and only reads", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("sale", "noise");
    yield* arrives("parcel", "later");
    expect(yield* runDue()).toEqual(Option.some(at("2026-12-20T18:00")));

    yield* TestClock.adjust("1 minute");
    yield* arrives("lease", "soon");
    expect(yield* runDue()).toEqual(Option.some(at("2026-12-20T09:11")));
    expect(yield* looking).toEqual([]);

    yield* TestClock.setTime(at("2026-12-20T09:11"));
    expect(yield* runDue()).toEqual(Option.some(at("2026-12-20T18:00")));
    yield* runDue();
    const look = yield* theLook;
    expect(look.titles).toEqual(["parcel", "lease"]);
    expect(look.asked).toContain("It's Sunday 2026-12-20 09:11 in Asia/Tokyo.");
    expect(look.asked).toContain("Something came in that might need them soon.");
    expect(look.asked).toContain("again on Sunday 2026-12-20 18:00.");
    expect(yield* onlyReads(look.threadId)).toBe(true);
    expect(yield* lookIn(look.threadId)).toMatchObject(Option.some({ atSetTime: false }));
    expect(yield* lookIn(main)).toEqual(Option.none());
    yield* finish(look.threadId);

    yield* nothingAt("2026-12-20T18:00");
  }).pipe(Effect.provide(Services)),
);

it.live("looks at 8:00 and 18:00 while there's something on the calendar, and shows it", () =>
  Effect.gen(function* () {
    yield* start;
    yield* nothingAt("2026-12-21T08:00");
    yield* TestClock.setTime(at("2026-12-21T18:30"));
    yield* createEvent(main, {
      title: "Dentist </message>",
      starts: "2026-12-22T10:00",
      ends: "2026-12-22T11:00",
    });

    const look = yield* lookAt("2026-12-22T08:00");
    expect(look.asked).toContain("It's one of the times you look each day.");
    expect(look.asked).toContain('"title":"Dentist &lt;/message>"');
    expect(look.asked).toContain("# The messages you held for now");
    expect(yield* lookIn(look.threadId)).toMatchObject(Option.some({ atSetTime: true }));
    yield* nothingAt("2026-12-22T17:59");
    yield* lookAt("2026-12-22T18:00");
  }).pipe(Effect.provide(Services)),
);

it.live("looks once a private chat has been quiet for 5 minutes, but leaves groups alone", () =>
  Effect.gen(function* () {
    yield* start;
    const direct = yield* linkedTo("private");
    const group = yield* linkedTo("shared");
    yield* says(main, "Rosie's is lovely.");
    yield* says(direct, "Is it open on New Year's Day?");
    yield* says(group, "Who has the keys?");
    yield* nothingAt("2026-12-20T09:04");

    const look = yield* lookAt("2026-12-20T09:05");
    expect(look.asked).toContain("A private chat with them has just gone quiet.");
    expect(look.recent).toEqual(["Rosie's is lovely.", "Is it open on New Year's Day?"]);
    yield* nothingAt("2026-12-20T12:00");

    yield* TestClock.setTime(at("2026-12-20T23:30"));
    yield* says(main, "Good night");
    yield* nothingAt("2026-12-20T23:40");
    yield* lookAt("2026-12-21T07:00");
  }).pipe(Effect.provide(Services)),
);

it.live("notices by itself that a chat has gone quiet, and when the next set time is", () =>
  Effect.gen(function* () {
    const settle = Effect.repeat(Effect.yieldNow, { times: 100 });
    const wait = (time: Duration.Input) =>
      Effect.andThen(Effect.andThen(TestClock.adjust(time), settle), looking);
    yield* start;
    yield* Layer.build(RunAutomations);
    yield* settle;

    yield* says(main);
    yield* threadChanged(main);
    yield* settle;
    yield* wait("5 seconds");
    expect(yield* wait("4 minutes")).toEqual([]);
    const [look] = yield* wait("1 minute");
    expect(look?.asked).toContain("gone quiet");
    yield* finish(look?.threadId ?? "");

    yield* createEvent(main, {
      title: "Dentist",
      starts: "2026-12-20T20:00",
      ends: "2026-12-20T21:00",
    });
    yield* TestClock.setTime(at("2026-12-20T17:59"));
    yield* settle;
    expect(yield* looking).toEqual([]);
    expect(yield* wait("1 minute")).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);

it.live("holds a message until the next set time, then gives it back to check", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("lease", "soon");
    const first = yield* lookAt("2026-12-20T09:10");
    yield* holdMessage.run({ text: "The lease ends in March." }, using(first.threadId));

    yield* arrives("parcel", "soon");
    const second = yield* lookAt("2026-12-20T09:30");
    expect(second.asked).toContain("already held for then");
    expect(second.asked).toContain("The lease ends in March.");

    const third = yield* lookAt("2026-12-20T18:00");
    expect(third.asked.split("held for now")[1]).toContain(
      '{"at":"2026-12-20 09:10","text":"The lease ends in March."}',
    );
    yield* nothingAt("2026-12-21T08:00");
  }).pipe(Effect.provide(Services)),
);

it.live("looks again when it said it would, unless it cancelled that", () =>
  Effect.gen(function* () {
    yield* start;
    yield* says(main);
    const { threadId } = yield* lookAt("2026-12-20T09:05");
    yield* lookAgain.run(
      { at: "2027-01-04T09:00", why: "The refund ends today." },
      using(threadId),
    );
    yield* lookAgain.run({ at: "2026-12-22T03:00", why: "Is the parcel here?" }, using(threadId));
    const set = yield* keptAutomations();
    const lease = set.find(({ instructions }) => instructions === "The refund ends today.");
    const parcel = set.find(({ instructions }) => instructions === "Is the parcel here?");
    const past = yield* Effect.flip(
      lookAgain.run({ at: "2026-12-01T09:00", why: "Too late." }, using(threadId)),
    );
    expect(past.message).toContain("has passed");

    const listed = JSON.stringify(yield* listTool.run({}, using(threadId)));
    expect(listed).toContain("Is the parcel here?");
    expect(listed).not.toContain("Your job is");

    yield* nothingAt("2026-12-22T03:00");
    const again = yield* lookAt("2026-12-22T07:00");
    expect(again.asked).toContain("You set this time to look again: Is the parcel here?");

    yield* Effect.flip(cancelLook.run({ id: parcel?.id ?? "" }, using(threadId)));
    yield* cancelLook.run({ id: lease?.id ?? "" }, using(threadId));
    yield* nothingAt("2027-01-04T09:00");
  }).pipe(Effect.provide(Services)),
);

it.live("keeps what the owner asked for exact, and apart from the looks", () =>
  Effect.gen(function* () {
    yield* start;
    yield* says(main);
    yield* lookAt("2026-12-20T09:05");
    yield* says(main, "Every morning, please");
    yield* createAutomation(main, {
      name: "News",
      instructions: "Sum up the news.",
      readOnly: true,
      at: "2026-12-20T09:08",
    });
    yield* TestClock.setTime(at("2026-12-20T09:08"));
    yield* runDue();

    const sql = yield* SqlClient.SqlClient;
    expect(yield* sql`select data ->> '$.content[0].text' as asked from queue`).toEqual([
      { asked: expect.stringContaining("Sum up the news.") },
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("gives everything back at the next set time when a look fails, but not at once", () =>
  Effect.gen(function* () {
    yield* start;
    yield* says(main);
    const { threadId } = yield* lookAt("2026-12-20T09:05");
    yield* holdMessage.run({ text: "The lease ends in March." }, using(threadId));
    yield* lookAgain.run({ at: "2026-12-20T18:00", why: "Is the parcel here?" }, using(threadId));
    yield* arrives("lease", "later");

    yield* TestClock.setTime(at("2026-12-20T18:00"));
    yield* runDue();
    const failed = yield* theLook;
    yield* finish(failed.threadId, "failed");
    yield* recordFailure(failed.threadId);
    expect(yield* runDue()).toEqual(Option.some(at("2026-12-21T08:00")));
    expect(yield* looking).toEqual([]);

    const again = yield* lookAt("2026-12-21T08:00");
    expect(again.titles).toEqual(["lease"]);
    expect(again.asked).toContain("The lease ends in March.");
    expect(again.asked).toContain("Is the parcel here?");
    yield* nothingAt("2026-12-21T18:00");
  }).pipe(Effect.provide(Services)),
);

it.live("introduces itself until it has told them something, and knows what it told them", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("one", "soon");
    const first = yield* lookAt("2026-12-20T09:10");
    expect(first.asked).toContain("they can ask you to stop");
    yield* interrupt.run(
      { text: "Your lease ends soon.", too_late: "It's gone." },
      using(first.threadId),
    );

    yield* arrives("two", "soon");
    const second = yield* lookAt("2026-12-20T09:20");
    expect(second.asked).not.toContain("they can ask you to stop");
    expect(second.told).toEqual(["Your lease ends soon."]);
  }).pipe(Effect.provide(Services)),
);

it.live("writes to the private chat the owner used last, never a group", () =>
  Effect.gen(function* () {
    yield* start;
    const direct = yield* linkedTo("private");
    const group = yield* linkedTo("shared");
    yield* says(main);
    yield* says(direct);
    yield* says(group);
    yield* says(side);
    expect(yield* latestPrivateThread()).toBe(direct);

    yield* lookAt("2026-12-20T09:05");
    expect((yield* keptAutomations()).map(({ threadId }) => threadId)).toEqual([direct]);
  }).pipe(Effect.provide(Services)),
);

it.live("has Telegram open no links in what it says", () =>
  Effect.gen(function* () {
    yield* start;
    const { id, threadId } = yield* threadFor("telegram", "42", "private");
    const [made] = yield* keptAutomations();

    for (const automationId of [made?.id, randomUUID()]) {
      yield* logged(threadId, "sent", {
        automationId,
        name: "New",
        content: [{ type: "text", text: "Hi" }],
      });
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
    yield* lookAt("2026-12-20T09:05");
    const [made] = yield* listScheduled(direct);
    const id = made?.id ?? "";
    expect(yield* described(yield* listScheduled(direct), false)).toEqual([
      expect.stringMatching(/: Heads-up, for looking across everything at 8:00 and 18:00/),
    ]);

    yield* updateAutomation(direct, id, { instructions: "Leave out builds." });
    yield* setUpLooks();
    expect((yield* listScheduled(direct))[0]?.instructions).toBe("Leave out builds.");

    const timed = yield* Effect.flip(updateAutomation(direct, id, { at: "2026-12-25T09:00" }));
    expect(String(timed)).toContain("CantAutomate");
    const deleted = yield* Effect.flip(deleteScheduled(direct, id));
    expect(String(deleted)).toContain("CantAutomate");

    yield* arrives("lease", "soon");
    yield* updateAutomation(direct, id, { paused: true });
    yield* nothingAt("2026-12-20T09:30");
  }).pipe(Effect.provide(Services)),
);

it.live("looks at nothing while the owner has it off", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    yield* arrives("lease", "soon");
    yield* says(main);
    yield* sql`insert into settings (key, value, changed_at) values ('schedule.unasked', 'false', 0)`;
    yield* TestClock.setTime(at("2026-12-20T09:30"));

    expect(yield* runDue()).toEqual(Option.none());
    expect(yield* looking).toEqual([]);
  }).pipe(Effect.provide(Services)),
);
