import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { turnFinished } from "@lumkin/api/events.ts";
import { RunAutomations, runDue } from "#automations/runs.ts";
import { shareCalendar } from "#calendar/calendars.ts";
import { createEvent, deleteEvent, updateEvent } from "#calendar/events.ts";
import { Database } from "#database/database.ts";
import { recordReceived, threadFor } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { ownerId, personFor } from "#people.ts";
import { guessTimeZone } from "#settings.ts";
import { nextPart } from "#telegram/delivery.ts";
import { claimThread, releaseClaim } from "#thread/claims.ts";
import { appendEvent, readEvents } from "#thread/events.ts";
import { addInput, takeInputs } from "#thread/queue.ts";
import { mainThread } from "#thread/threads.ts";
import { runIteration } from "#thread/worker.ts";
import { inProcess } from "#thread/wakeup.ts";
import {
  createEventReminder,
  listScheduled,
  updateEventReminder,
  updateReminder,
} from "#tools/automations.ts";
import { toListeners } from "#updates.ts";
import { inNewDataDirectory, NewWorkspace, nothing } from "./new-database.ts";
import { rowId, withRowNumbers } from "./row-numbers.ts";

const Services = Layer.mergeAll(
  inNewDataDirectory(Layer.merge(Database, LocalFiles.layer)),
  toListeners,
  inProcess,
  NewWorkspace,
  TestClock.layer(),
);

const at = (local: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime("Asia/Tokyo").epochMilliseconds;
const goTo = (local: string) => TestClock.setTime(at(local));

const said = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("");

const says = (threadId: string, authorId: string) =>
  Effect.gen(function* () {
    yield* addInput({ threadId, data: { authorId, content: [{ type: "text", text: "Hi." }] } });
    const claim = yield* Effect.flatMap(claimThread(), Effect.fromOption);
    yield* takeInputs(claim);
    yield* appendEvent(claim, { type: turnFinished, data: { reason: "done" } });
    yield* releaseClaim(claim);
  });

const start = Effect.gen(function* () {
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-22T00:00:00Z")));
  yield* guessTimeZone("Asia/Tokyo");
  const main = yield* mainThread();
  yield* says(main, yield* ownerId());

  return main;
});

const shown = <E, R>(ran: Effect.Effect<typeof Content.Type, E, R>) =>
  Effect.flatMap(ran, (content) => withRowNumbers(said(content)));

const remind = (
  threadId: string,
  {
    event,
    ...given
  }: Omit<Parameters<typeof createEventReminder.run>[0], "event"> & { readonly event?: number },
) =>
  Effect.gen(function* () {
    const about = event === undefined ? {} : { event: yield* rowId("calendar_events", event) };

    return yield* shown(
      createEventReminder.run({ ...given, ...about }, { threadId, callId: "call" }),
    );
  });
const change = (
  threadId: string,
  {
    id,
    ...given
  }: Omit<Parameters<typeof updateEventReminder.run>[0], "id"> & { readonly id: number },
) =>
  Effect.flatMap(rowId("automations", id), (id) =>
    shown(updateEventReminder.run({ id, ...given }, { threadId, callId: "call" })),
  );
const list = (threadId: string) => shown(listScheduled.run({}, { threadId, callId: "call" }));

const why = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.flatMap(Effect.flip(effect), (error) =>
    withRowNumbers(error instanceof Error ? error.message : String(error)),
  );

const sentBy = (local: string, threadId: string) =>
  Effect.gen(function* () {
    yield* goTo(local);
    yield* runDue();
    yield* runDue();
    while (true) {
      const claim = yield* claimThread();
      if (claim._tag === "None") {
        break;
      }
      yield* runIteration(claim.value, () => Effect.die(new Error("The model was called")));
      yield* releaseClaim(claim.value);
    }

    return (yield* readEvents(threadId)).flatMap((event) =>
      event.type === "sent"
        ? [
            [
              event.data.event?.title,
              DateTime.formatIso(
                DateTime.makeUnsafe((event.data.event?.from ?? 0) + 9 * 3_600_000),
              ).slice(5, 16),
            ].join(" "),
          ]
        : [],
    );
  });

const group = (chat: string, title: string) =>
  Effect.gen(function* () {
    const { id, threadId } = yield* threadFor("telegram", chat, "shared");
    yield* recordReceived({ externalThreadId: id, externalId: "1", payload: { chat: { title } } });
    yield* says(threadId, yield* ownerId());

    return threadId;
  });

it.live("reminds before an event with its own details, once, and again if it moves", () =>
  Effect.gen(function* () {
    const main = yield* start;
    yield* createEvent(main, { title: "Dentist", starts: "2026-12-25T15:00", place: "Ebisu" });

    expect(yield* remind(main, { minutes: 60, event: 1, message: "Bring your card." })).toBe(
      "The reminder is set for 60 minutes before Dentist, at 2026-12-25T14:00:00.000+09:00[Asia/Tokyo]. Its id is 1.",
    );
    expect(yield* sentBy("2026-12-25T13:59", main)).toEqual([]);
    expect(yield* sentBy("2026-12-25T14:00", main)).toEqual(["Dentist 12-25T15:00"]);
    expect((yield* readEvents(main)).find(({ type }) => type === "sent")?.data).toEqual({
      automationId: yield* rowId("automations", 1),
      event: {
        title: "Dentist",
        place: "Ebisu",
        from: at("2026-12-25T15:00"),
        to: at("2026-12-25T16:00"),
        allDay: false,
      },
      content: [{ type: "text", text: "Bring your card." }],
    });

    yield* updateEvent(main, yield* rowId("calendar_events", 1), { title: "Dentist, Dr Mori" });
    expect(yield* sentBy("2026-12-25T14:10", main)).toHaveLength(1);
    yield* updateEvent(main, yield* rowId("calendar_events", 1), { starts: "2026-12-26T09:00" });
    expect(yield* list(main)).toContain("60 minutes before Dentist, Dr Mori, at 2026-12-26T08:00");
    expect(yield* sentBy("2026-12-26T08:00", main)).toEqual([
      "Dentist 12-25T15:00",
      "Dentist, Dr Mori 12-26T09:00",
    ]);
    expect(yield* list(main)).toBe("Nothing's set up.");
  }).pipe(Effect.provide(Services)),
);

it.live("covers each date of a series, but not skipped ones, even once it's split in two", () =>
  Effect.gen(function* () {
    const main = yield* start;
    yield* createEvent(main, {
      title: "Piano",
      starts: "2026-12-23T17:00",
      repeats: "FREQ=WEEKLY",
    });
    yield* remind(main, { minutes: 30, event: 1 });

    expect(yield* sentBy("2026-12-23T16:30", main)).toEqual(["Piano 12-23T17:00"]);
    yield* deleteEvent(main, yield* rowId("calendar_events", 1), {
      on: "2026-12-30",
      which: "this",
    });
    expect(yield* sentBy("2026-12-30T16:45", main)).toHaveLength(1);
    yield* updateEvent(main, yield* rowId("calendar_events", 1), {
      on: "2027-01-13",
      which: "following",
      starts: "2027-01-13T18:00",
    });
    expect(yield* sentBy("2027-01-06T16:30", main)).toHaveLength(2);
    expect(yield* sentBy("2027-01-13T17:29", main)).toHaveLength(2);
    expect(yield* sentBy("2027-01-13T17:30", main)).toEqual([
      "Piano 12-23T17:00",
      "Piano 01-06T17:00",
      "Piano 01-13T18:00",
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("reminds of every event that takes up time, clashing ones too, and late ones at once", () =>
  Effect.gen(function* () {
    const main = yield* start;
    yield* createEvent(main, { title: "Already soon", starts: "2026-12-22T09:20" });
    expect(yield* remind(main, { minutes: 30 })).toContain("30 minutes before every event");
    yield* createEvent(main, { title: "Standup", starts: "2026-12-23T10:00" });
    yield* createEvent(main, { title: "Dentist", starts: "2026-12-23T10:00" });
    yield* createEvent(main, { title: "Birthday", starts: "2026-12-23", busy: false });

    expect(yield* sentBy("2026-12-22T09:05", main)).toEqual([]);
    expect(yield* sentBy("2026-12-23T09:30", main)).toEqual([
      "Dentist 12-23T10:00",
      "Standup 12-23T10:00",
    ]);
    yield* createEvent(main, { title: "Call", starts: "2026-12-23T09:40" });
    expect((yield* sentBy("2026-12-23T09:31", main)).at(-1)).toBe("Call 12-23T09:40");

    yield* createEvent(main, { title: "Missed", starts: "2026-12-24T10:00" });
    expect(yield* sentBy("2026-12-24T10:00", main)).toHaveLength(3);
    yield* createEvent(main, { title: "Paused", starts: "2026-12-25T10:00" });
    yield* change(main, { id: 1, paused: true });
    expect(yield* sentBy("2026-12-25T09:35", main)).toHaveLength(3);
    yield* change(main, { id: 1, paused: false });
    expect(yield* sentBy("2026-12-25T09:40", main)).toHaveLength(3);
    expect(yield* list(main)).toContain("30 minutes before every event");
  }).pipe(Effect.provide(Services)),
);

it.live("reminds a group only of what it can see", () =>
  Effect.gen(function* () {
    const main = yield* start;
    const family = yield* group("-100", "Family");
    yield* createEvent(main, { title: "Therapy", starts: "2026-12-23T10:00" });
    yield* createEvent(family, { title: "Dinner", starts: "2026-12-23T10:00" });
    yield* shareCalendar(main, { calendar: "Personal", group: "Family", level: "busy" });

    yield* remind(family, { minutes: 60 });
    expect(yield* why(remind(family, { minutes: 60, event: 1 }))).not.toContain("Therapy");
    expect(yield* sentBy("2026-12-23T09:00", family)).toEqual(["Dinner 12-23T10:00"]);

    const next = yield* Effect.flatMap(nextPart(family), Effect.fromOption);
    expect(next).toMatchObject({ html: "⏰ <b>Dinner</b>\n\n10:00 to 11:00" });
  }).pipe(Effect.provide(Services)),
);

it.live("turns down what can't be reminded of, and says which tool to use", () =>
  Effect.gen(function* () {
    const main = yield* start;
    const family = yield* group("-100", "Family");
    yield* createEvent(main, { title: "Call", starts: "2026-12-22T09:30" });

    expect(yield* why(remind(main, { minutes: 60, event: 1 }))).toContain("Give fewer minutes");
    expect(yield* why(remind(main, { minutes: 5, event: 9 }))).toContain(
      `There's no event ${nothing} here`,
    );
    yield* remind(main, { minutes: 5, event: 1 });
    expect(yield* why(change(main, { id: 1, minutes: 60 }))).toContain("Give fewer minutes");
    expect(yield* change(main, { id: 1, minutes: 10 })).toContain(
      "is set for 10 minutes before Call",
    );
    expect(
      yield* why(
        updateReminder.run(
          { id: yield* rowId("automations", 1), message: "x" },
          { threadId: main, callId: "call" },
        ),
      ),
    ).toContain("so use update_event_reminder");

    yield* says(family, yield* personFor("telegram", "9", "Ana"));
    expect(yield* why(remind(family, { minutes: 5 }))).toContain("Only the owner can do that");
  }).pipe(Effect.provide(Services)),
);

it.live("notices an event as it's added", () =>
  Effect.gen(function* () {
    const main = yield* start;
    const sql = yield* SqlClient.SqlClient;
    const runs = Effect.map(sql`select id from automation_runs`, (rows) => rows.length);
    const settle = Effect.repeat(Effect.yieldNow, { times: 80 });
    yield* remind(main, { minutes: 10 });
    yield* Layer.build(RunAutomations);
    yield* settle;

    yield* createEvent(main, { title: "Call", starts: "2026-12-22T09:30" });
    yield* settle;
    yield* TestClock.adjust("19 minutes");
    yield* settle;
    expect(yield* runs).toBe(0);
    yield* TestClock.adjust("1 minute");
    yield* settle;
    expect(yield* runs).toBe(1);
  }).pipe(Effect.scoped, Effect.provide(Services)),
);
