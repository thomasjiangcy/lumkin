import { randomUUID } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Clock, DateTime, Duration, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  createAutomation,
  keptAutomations,
  listScheduled,
  updateAutomation,
} from "#automations/automations.ts";
import { described } from "#automations/described.ts";
import { recordFailure } from "#automations/failures.ts";
import { runDue } from "#automations/runs.ts";
import { createEvent, deleteEvent, listEvents, updateEvent } from "#calendar/events.ts";
import { rowsAbout } from "#calendar/rows.ts";
import { Database } from "#database/database.ts";
import { nameGroup, setBlocked, threadFor } from "#external/threads.ts";
import * as LocalFiles from "#files/local.ts";
import { answer, approve, drop, heldIn, hold, openHeld, sharesWith, undo } from "#held/actions.ts";
import { CarryOutHeld } from "#held/carry-out.ts";
import { setUpLooks } from "#looks/looks.ts";
import { guessTimeZone } from "#settings.ts";
import { visibleTo } from "#notes/notes.ts";
import { hasLookedEnough, isPrivateLook } from "#sharing/looks.ts";
import { claimThread } from "#thread/claims.ts";
import { readEvents } from "#thread/events.ts";
import { groupWorkspaceOf, kindOf } from "#thread/kind.ts";
import { runIteration } from "#thread/worker.ts";
import { inProcess } from "#thread/wakeup.ts";
import { closeCard } from "#tools/close-card.ts";
import { sendCard } from "#tools/send-card.ts";
import { showCardTool, stopSharing, tellOwner, updateCard } from "#tools/sharing.ts";
import { toListeners } from "#updates.ts";
import { WithoutModel } from "../embedding-model.ts";
import { logged } from "./logged.ts";
import {
  inNewDataDirectory,
  main,
  NewWorkspace,
  NothingConnected,
  OnlyOwnCalendars,
  owner,
} from "./new-database.ts";
import { save } from "./saved-notes.ts";
import { soon } from "./waiting.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(`${iso}+09:00`));

const Clocked = Layer.effectDiscard(TestClock.setTime(at("2026-12-20T09:00"))).pipe(
  Layer.provideMerge(TestClock.layer()),
);

const Services = CarryOutHeld.pipe(
  Layer.provideMerge(OnlyOwnCalendars),
  Layer.provideMerge(WithoutModel),
  Layer.provideMerge(
    Layer.mergeAll(
      inNewDataDirectory(Layer.merge(Database, LocalFiles.layer)),
      NothingConnected,
      NewWorkspace,
      toListeners,
      inProcess,
    ),
  ),
  Layer.provideMerge(Clocked),
);

const theLims = Effect.gen(function* () {
  yield* guessTimeZone("Asia/Tokyo");
  const { id, threadId } = yield* threadFor("telegram", "-100", "shared");
  yield* nameGroup(id, "The Lims");
  yield* setUpLooks();

  return threadId;
});

const now = Clock.currentTimeMillis;

const asks = Effect.fnUntraced(function* (threadId: string, text: string) {
  yield* TestClock.adjust("1 minute");
  yield* logged(
    threadId,
    "input",
    {
      queueId: randomUUID(),
      authorId: owner,
      authorName: "Mei",
      receivedAt: yield* now,
      content: [{ type: "text", text }],
    },
    yield* now,
  );
});

const replies = Effect.fnUntraced(function* (threadId: string, text = "I can't see that here.") {
  yield* logged(
    threadId,
    "model-responded",
    {
      api: "openai-responses",
      provider: "openai",
      model: "gpt",
      content: [{ type: "text", text }],
      stopReason: "stop",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    },
    yield* now,
  );
  yield* logged(threadId, "turn-finished", { reason: "done" }, yield* now);
});

const Started = Schema.Struct({
  threadId: Schema.String,
  data: Schema.fromJsonString(
    Schema.Struct({
      content: Schema.Array(Schema.Struct({ text: Schema.String })),
      recent: Schema.optionalKey(Schema.Array(Schema.Struct({ text: Schema.String }))),
    }),
  ),
});

const startedIn = Effect.fnUntraced(function* (kind: "automation" | "shared-automation") {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* Schema.decodeUnknownEffect(Schema.Array(Started))(
    yield* sql`select thread_id as threadId, data from queue where kind = 'automation' order by seq`,
  );

  return yield* Effect.filter(rows, ({ threadId }) =>
    Effect.map(kindOf(threadId), (is) => is === kind),
  );
});

const privateLooks = Effect.flatMap(startedIn("automation"), (all) =>
  Effect.filter(all, ({ threadId }) => isPrivateLook(threadId)),
);

const endLook = Effect.fnUntraced(function* (threadId: string) {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from queue where thread_id = ${threadId}`;
  yield* logged(threadId, "turn-finished", { reason: "done" }, yield* now);
});

const lookAfter = Effect.fnUntraced(function* (threadId: string, asked: string) {
  yield* asks(threadId, asked);
  yield* replies(threadId);
  yield* runDue();
  const [look] = yield* privateLooks;

  return look ?? (yield* Effect.die("No private look started"));
});

const deliver = Effect.fnUntraced(function* (threadId: string) {
  const claim = yield* Effect.flatMap(claimThread(threadId), Effect.fromOption);

  yield* runIteration(claim, () => Effect.succeed("done" as const));
});

const clinic = { title: "Fertility clinic", starts: "2027-01-12T18:00" };
const words = "Daniel isn't free on the evening of 12 January.";
const why = "Mei asked who can make dinner.";

const using = (threadId: string, callId = randomUUID()) => ({ threadId, callId });

const failure = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.flip(effect), (error) => (error instanceof Error ? error.message : ""));

const theCard = Effect.map(openHeld(), ([held]) => held?.id ?? "");

const withACard = Effect.gen(function* () {
  const group = yield* theLims;
  const [event] = yield* createEvent(main, clinic);
  const id = event?.id ?? "";
  const look = yield* lookAfter(group, "Dinner on the 12th?");

  yield* showCardTool.run(
    { words, why, from: [{ kind: "event", id }], last_day: "2027-01-12" },
    using(look.threadId),
  );
  yield* endLook(look.threadId);
  yield* deliver(main);

  return { group, event: id, look, card: yield* theCard };
});

const stateOf = Effect.fnUntraced(function* (group: string, id: string) {
  return (yield* sharesWith(group)).find((each) => each.id === id)?.state;
});

const reaches = (group: string, id: string, state: string) =>
  TestClock.withLive(
    soon(
      Effect.filterOrFail(
        stateOf(group, id),
        (is) => is === state,
        () => "Not yet",
      ),
    ),
  );

const allows = Effect.fnUntraced(function* (id: string) {
  expect(yield* approve(id)).toBe(true);
  yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
  yield* TestClock.adjust("6 seconds");
});

const everythingSaidIn = Effect.fnUntraced(function* (group: string) {
  const sql = yield* SqlClient.SqlClient;
  const runs = yield* startedIn("shared-automation");
  const events = yield* sql`select data from events where thread_id = ${group}`;

  return JSON.stringify([runs, events]);
});

it.live("looks privately after it replies in a group, once for everything said meanwhile", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    yield* asks(group, "Dinner on the 12th?");
    yield* runDue();
    expect(yield* privateLooks).toEqual([]);

    yield* replies(group);
    yield* runDue();
    yield* runDue();
    const [look, another] = yield* privateLooks;
    expect(another).toBeUndefined();
    expect(look?.data.content[0]?.text).toContain("in the group The Lims");
    expect(look?.data.recent?.map(({ text }) => text)).toEqual([
      "Dinner on the 12th?",
      "I can't see that here.",
    ]);

    yield* asks(group, "Or the 13th?");
    yield* replies(group);
    yield* asks(group, "Or the 14th?");
    yield* replies(group);
    yield* runDue();
    expect(yield* privateLooks).toHaveLength(1);

    yield* endLook(look?.threadId ?? "");
    yield* runDue();
    const next = yield* privateLooks;
    expect(next).toHaveLength(1);
    expect(JSON.stringify(next)).toContain("Or the 14th?");
    yield* endLook(next[0]?.threadId ?? "");
    yield* runDue();
    expect(yield* privateLooks).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live(
  "looks again when a private look failed, and tells only the owner if it keeps failing",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const group = yield* theLims;
      const fails = Effect.fnUntraced(function* (threadId: string) {
        yield* sql`delete from queue where thread_id = ${threadId}`;
        yield* logged(threadId, "turn-finished", { reason: "failed" }, yield* now);
        yield* recordFailure(threadId);
      });
      const told = sql`select thread_id as threadId, data ->> 'name' as name from queue
      where kind = 'automation-failed'`;

      yield* fails((yield* lookAfter(group, "Dinner on the 12th?")).threadId);
      yield* runDue();
      expect(yield* privateLooks).toEqual([]);

      for (const times of [1, 2, 3]) {
        yield* TestClock.adjust("1 day");
        yield* runDue();
        const [look, ...others] = yield* privateLooks;

        expect(others).toEqual([]);
        yield* fails(look?.threadId ?? "");
        expect(yield* told, `after ${times} more`).toEqual([
          { threadId: main, name: expect.stringContaining("The Lims") },
        ]);
      }
      yield* TestClock.adjust("1 day");
      yield* runDue();
      yield* endLook((yield* privateLooks)[0]?.threadId ?? "");
      yield* TestClock.adjust("1 day");
      yield* runDue();
      expect(yield* privateLooks).toEqual([]);
    }).pipe(Effect.provide(Services)),
);

it.live("doesn't look when the owner or the group wants Lumkin to write only when asked", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const group = yield* theLims;
    const looksOnceAsked = Effect.gen(function* () {
      yield* asks(group, "Dinner on the 12th?");
      yield* replies(group);
      yield* runDue();
      const found = yield* privateLooks;
      yield* Effect.forEach(found, ({ threadId }) => endLook(threadId));

      return found.length;
    });
    const pausing = Effect.fnUntraced(function* (id: string, paused: boolean) {
      yield* logged(main, "input", {
        queueId: randomUUID(),
        authorId: owner,
        receivedAt: 0,
        content: [],
      });
      yield* updateAutomation(main, id, { paused });
    });
    const all = yield* keptAutomations();
    const own = all.find(({ trigger }) => trigger.kind === "private-looks")?.id ?? "";
    const groups = all.find(({ threadId }) => threadId === group)?.id ?? "";

    expect(yield* looksOnceAsked).toBe(1);
    yield* sql`insert into settings (key, value, changed_at) values ('schedule.unasked', 'false', 0)`;
    expect(yield* looksOnceAsked).toBe(0);
    yield* sql`delete from settings where key = 'schedule.unasked'`;
    for (const id of [own, groups]) {
      yield* pausing(id, true);
      expect(yield* looksOnceAsked).toBe(0);
      yield* pausing(id, false);
    }
    yield* TestClock.adjust("1 minute");
    expect(yield* looksOnceAsked).toBe(1);
    yield* setBlocked("telegram", "-100", true);
    expect(yield* looksOnceAsked).toBe(0);
    expect(yield* described(yield* listScheduled(main), true)).toEqual(
      expect.arrayContaining([expect.stringContaining("after you reply in the group The Lims")]),
    );
  }).pipe(Effect.provide(Services)),
);

it.live("shows the owner a card, and tells the group only its words once they allow it", () =>
  Effect.gen(function* () {
    const { group, card, look } = yield* withACard;

    expect(yield* readEvents(main)).toMatchObject([
      {
        type: "sent",
        data: {
          runThreadId: look.threadId,
          card: { id: card, group: "The Lims", why },
          content: [{ type: "text", text: words }],
        },
      },
      { type: "turn-finished" },
    ]);
    expect(yield* heldIn(main, [card])).toMatchObject([{ id: card, state: "waiting" }]);

    expect(yield* approve(card)).toBe(true);
    expect(yield* undo(card)).toBe(true);
    yield* TestClock.adjust("1 hour");
    expect(yield* startedIn("shared-automation")).toEqual([]);

    yield* allows(card);
    yield* reaches(group, card, "done");
    const [told, another] = yield* startedIn("shared-automation");
    expect(another).toBeUndefined();
    expect(told?.data.content[0]?.text).toContain(words);
    const said = yield* everythingSaidIn(group);
    for (const secret of [clinic.title, why, "18:00"]) {
      expect(said).not.toContain(secret);
    }
  }).pipe(Effect.provide(Services)),
);

it.live("tells the group nothing when the owner says no, and doesn't ask about it again", () =>
  Effect.gen(function* () {
    const { group, card, event } = yield* withACard;
    yield* drop(card);
    yield* TestClock.adjust("1 hour");
    expect(yield* everythingSaidIn(group)).not.toContain(words);

    const look = yield* lookAfter(group, "So who's free on the 12th?");
    expect(look.data.content[0]?.text).toContain('"outcome":"they said no"');
    expect(
      yield* failure(
        showCardTool.run(
          { words: "Daniel is busy then.", why, from: [{ kind: "event", id: event }] },
          using(look.threadId),
        ),
      ),
    ).toContain("said no");
    expect(yield* openHeld()).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("asks once about a thing, and only from things it really found", () =>
  Effect.gen(function* () {
    const { group, card, event } = yield* withACard;
    const look = yield* lookAfter(group, "Anyone?");
    const shows = (from: { readonly kind: "note" | "event" | "email"; readonly id: string }) =>
      showCardTool.run({ words, why, from: [from] }, using(look.threadId));
    expect(look.data.content[0]?.text).toContain('"outcome":"waiting for their answer"');

    expect(yield* failure(shows({ kind: "event", id: event }))).toContain("already waiting");
    expect(yield* failure(shows({ kind: "event", id: randomUUID() }))).toContain("no event");
    expect(yield* failure(shows({ kind: "note", id: "0a1b2c3d" }))).toContain("no note");
    expect(yield* failure(shows({ kind: "email", id: "ana@example.com/1" }))).toContain(
      "isn't an id",
    );
    const [note] = [yield* save(main, "Leo is allergic to nuts.")];
    yield* shows({ kind: "note", id: note.slice(0, 8) });
    expect(yield* openHeld()).toHaveLength(2);

    yield* updateEvent(main, event, { starts: "2027-01-13T18:00" });
    yield* shows({ kind: "event", id: event });
    expect(yield* stateOf(group, card)).toBe("outdated");
    expect(yield* openHeld()).toHaveLength(2);
    expect(
      yield* failure(
        showCardTool.run(
          { words, why, from: [{ kind: "event", id: event }], last_day: "2026-12-01" },
          using(look.threadId),
        ),
      ),
    ).toContain("has passed");
  }).pipe(Effect.provide(Services)),
);

it.live("shares nothing when the event has changed since, and looks again", () =>
  Effect.gen(function* () {
    for (const changes of [
      (id: string) => updateEvent(main, id, { starts: "2027-01-13T18:00" }),
      (id: string) => deleteEvent(main, id),
    ]) {
      yield* Effect.gen(function* () {
        const { group, card, event } = yield* withACard;
        expect(yield* rowsAbout([event])).toHaveLength(1);
        yield* changes(event);
        yield* allows(card);
        yield* reaches(group, card, "outdated");
        expect(yield* startedIn("shared-automation")).toEqual([]);

        yield* runDue();
        const [again] = yield* privateLooks;
        expect(again?.data.content[0]?.text).toContain("# What went out of date");
        expect(again?.data.content[0]?.text).toContain(words);
        yield* endLook(again?.threadId ?? "");
        yield* runDue();
        expect(yield* privateLooks).toEqual([]);
      }).pipe(Effect.provide(Layer.fresh(Services)));
    }
  }),
);

it.live("closes a card by itself once the group has no more use for it", () =>
  Effect.gen(function* () {
    const { group, card } = yield* withACard;
    yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
    yield* TestClock.setTime(at("2027-01-12T23:00"));
    expect(yield* stateOf(group, card)).toBe("waiting");
    yield* TestClock.setTime(at("2027-01-13T00:01"));
    yield* reaches(group, card, "outdated");
    expect(yield* approve(card)).toBe(false);

    yield* runDue();
    expect(yield* privateLooks).toEqual([]);
    yield* deliver(main);
    expect((yield* readEvents(main)).at(-2)).toMatchObject({
      type: "answered",
      data: { answer: "settled", result: expect.stringContaining("out of date") },
    });
  }).pipe(Effect.provide(Services)),
);

it.live("changes the words on a card when asked, but never shares them itself", () =>
  Effect.gen(function* () {
    const { group, card } = yield* withACard;
    expect(yield* failure(sendCard.run({ card }, using(main)))).toContain("pressing Allow");

    const { held } = yield* updateCard.run(
      { card, words: "Daniel can join after 8 on 12 January." },
      using(main),
    );
    expect(yield* stateOf(group, card)).toBe("replaced");
    expect(yield* approve(card)).toBe(false);
    expect(yield* failure(updateCard.run({ card, words }, using(main)))).toContain("no card");

    yield* TestClock.adjust("1 hour");
    expect(yield* startedIn("shared-automation")).toEqual([]);
    yield* allows(held);
    yield* reaches(group, held, "done");
    const said = yield* everythingSaidIn(group);
    expect(said).toContain("after 8");
    expect(said).not.toContain(words);
  }).pipe(Effect.provide(Services)),
);

it.live("closes a card when the owner asks", () =>
  Effect.gen(function* () {
    const { group, card } = yield* withACard;

    yield* closeCard.run({}, using(main));
    expect(yield* stateOf(group, card)).toBe("dropped");
  }).pipe(Effect.provide(Services)),
);

it.live("shows a card and sends messages only to the owner, and only from a private look", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { group, event } = yield* withACard;
    const from = [{ kind: "event", id: event }] as const;

    yield* createAutomation(group, {
      name: "News",
      instructions: "Sum up the news.",
      readOnly: true,
      at: "2026-12-20T10:00",
    });
    yield* TestClock.setTime(at("2026-12-20T10:00"));
    yield* runDue();
    const [other] = yield* startedIn("shared-automation");
    for (const threadId of [main, group, other?.threadId ?? ""]) {
      expect(
        yield* failure(showCardTool.run({ words, why, from: [...from] }, using(threadId))),
      ).toContain("only while you take a private look");
    }

    const look = yield* lookAfter(group, "Shall we plan Mei's party here?");
    yield* tellOwner.run({ text: "Mei will see that." }, using(look.threadId));
    expect(
      yield* sql`select distinct thread_id as threadId from queue where kind = 'notice'`,
    ).toEqual([{ threadId: main }]);
  }).pipe(Effect.provide(Services)),
);

it.live("stops looking after ten steps", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const { threadId } = yield* lookAfter(group, "Dinner on the 12th?");

    for (let step = 0; step < 9; step++) {
      yield* logged(threadId, "model-responded", {});
    }
    expect(yield* hasLookedEnough(threadId)).toBe(false);
    yield* logged(threadId, "model-responded", {});
    expect(yield* hasLookedEnough(threadId)).toBe(true);
  }).pipe(Effect.provide(Services)),
);

const answers = Effect.fnUntraced(function* (id: string, choice: string) {
  yield* TestClock.adjust("1 second");
  return yield* answer(id, choice);
});

const alwaysAllows = Effect.fnUntraced(function* (group: string, id: string, what = "record") {
  expect(yield* answers(id, "always")).toBe(true);
  expect(yield* answers(id, what)).toBe(true);
  yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
  yield* TestClock.adjust("1 second");
  yield* reaches(group, id, "done");
});

const seenIn = Effect.fnUntraced(function* (threadId: string) {
  const { events } = yield* listEvents(threadId, { from: "2027-01-01" });

  return events.map(({ title, hidden, starts }) => (hidden ? "busy" : `${title} ${starts}`));
});

const notesIn = Effect.fnUntraced(function* (group: string) {
  const workspace = Option.getOrThrow(yield* groupWorkspaceOf(group));

  return (yield* visibleTo(workspace, "all")).flatMap(({ note }) =>
    note.ended ? [] : [note.text],
  );
});

const friends = Effect.gen(function* () {
  const { id, threadId } = yield* threadFor("telegram", "-200", "shared");
  yield* nameGroup(id, "Friends");

  return threadId;
});

const toldGroup = Effect.map(
  startedIn("shared-automation"),
  (runs) => runs.at(-1)?.data.content[0]?.text,
);

it.live("lets a group see one event for good, once the owner has seen it and says so", () =>
  Effect.gen(function* () {
    const { group, card, event, look } = yield* withACard;
    const other = yield* friends;
    yield* createEvent(main, { title: "Job interview", starts: "2027-01-14T10:00" });

    expect(yield* answers(card, "record")).toBe(false);
    expect(yield* answers(card, "always")).toBe(true);
    expect(yield* heldIn(main, [card])).toMatchObject([
      { state: "asked", action: { record: { title: clinic.title, starts: "2027-01-12T18:00" } } },
    ]);
    expect(yield* approve(card)).toBe(false);
    yield* TestClock.adjust("1 hour");
    expect(yield* seenIn(group)).toEqual([]);
    expect(yield* answers(card, "back")).toBe(true);
    expect(yield* answers(card, "record")).toBe(false);
    expect(yield* stateOf(group, card)).toBe("waiting");

    yield* alwaysAllows(group, card);
    expect(yield* seenIn(group)).toEqual(["Fertility clinic 2027-01-12T18:00"]);
    expect(yield* seenIn(other)).toEqual([]);
    expect(yield* toldGroup).toContain("calendar__list_events");
    expect(yield* everythingSaidIn(group)).not.toContain(clinic.title);
    expect(yield* failure(updateEvent(group, event, { title: "Ours" }))).toBeDefined();
    expect(yield* seenIn(group)).toEqual(["Fertility clinic 2027-01-12T18:00"]);

    yield* updateEvent(main, event, { starts: "2027-01-13T18:00", visibility: "private" });
    expect(yield* seenIn(group)).toEqual(["Fertility clinic 2027-01-13T18:00"]);
    expect(
      yield* failure(
        showCardTool.run(
          { words, why, from: [{ kind: "event", id: event }] },
          using(look.threadId),
        ),
      ),
    ).toContain("already use that");

    const stops = stopSharing.run({ kind: "event", id: event, group: "The Lims" }, using(main));
    yield* stops;
    expect(yield* seenIn(group)).toEqual([]);
    expect(yield* failure(stops)).toContain("doesn't always let The Lims");
  }).pipe(Effect.provide(Services)),
);

it.live("keeps showing a group every date of an event when its later dates change", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const [event] = yield* createEvent(main, {
      title: "Physio",
      starts: "2027-01-05T18:00",
      repeats: "FREQ=WEEKLY;COUNT=3",
    });
    const id = event?.id ?? "";
    const look = yield* lookAfter(group, "Tuesdays?");
    yield* showCardTool.run({ words, why, from: [{ kind: "event", id }] }, using(look.threadId));
    yield* alwaysAllows(group, yield* theCard);

    yield* updateEvent(main, id, {
      on: "2027-01-12T18:00",
      which: "following",
      starts: "2027-01-12T19:00",
    });
    expect(yield* seenIn(group)).toEqual([
      "Physio 2027-01-05T18:00",
      "Physio 2027-01-12T19:00",
      "Physio 2027-01-19T19:00",
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("lets a group see a whole calendar, but not what's marked private on it", () =>
  Effect.gen(function* () {
    const { group, card } = yield* withACard;
    yield* createEvent(main, { title: "Swimming", starts: "2027-01-14T10:00" });
    yield* createEvent(main, {
      title: "Job interview",
      starts: "2027-01-15T10:00",
      visibility: "private",
    });
    yield* alwaysAllows(group, card, "calendar");

    expect((yield* seenIn(group)).toSorted()).toEqual([
      "Fertility clinic 2027-01-12T18:00",
      "Swimming 2027-01-14T10:00",
      "busy",
    ]);
    expect(yield* toldGroup).toContain("calendar__list_events");
  }).pipe(Effect.provide(Services)),
);

it.live("offers no whole calendar for an event marked private", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const [event] = yield* createEvent(main, { ...clinic, visibility: "private" });
    const look = yield* lookAfter(group, "Dinner?");
    yield* showCardTool.run(
      { words, why, from: [{ kind: "event", id: event?.id ?? "" }] },
      using(look.threadId),
    );
    const card = yield* theCard;

    expect(yield* answers(card, "always")).toBe(true);
    expect(yield* answers(card, "calendar")).toBe(false);
    expect(yield* stateOf(group, card)).toBe("asked");
  }).pipe(Effect.provide(Services)),
);

it.live("lets a group use one note and what it changes to, and no other", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const other = yield* friends;
    const nuts = yield* save(main, "Leo can't eat nuts.");
    const surprise = yield* save(main, "Leo's birthday trip is a surprise.");
    const look = yield* lookAfter(group, "Which cake for Leo?");
    yield* showCardTool.run(
      { words: "Leo has an allergy.", why, from: [{ kind: "note", id: nuts.slice(0, 8) }] },
      using(look.threadId),
    );
    const card = yield* theCard;
    expect(yield* heldIn(main, [card])).toMatchObject([
      { action: { words: "Leo can't eat nuts.", record: { kind: "note" } } },
    ]);
    for (const choice of ["always", "record"]) {
      expect(yield* answers(card, choice)).toBe(false);
    }
    expect(yield* approve(card)).toBe(true);
    expect(yield* undo(card)).toBe(true);
    yield* TestClock.adjust("1 hour");
    expect(yield* notesIn(group)).toEqual([]);

    yield* allows(card);
    yield* reaches(group, card, "done");
    expect(yield* notesIn(group)).toEqual(["Leo can't eat nuts."]);
    expect(yield* notesIn(other)).toEqual([]);
    expect(yield* toldGroup).toContain("notes__search");

    const changed = yield* save(main, "Leo can't eat nuts or eggs.", {
      replaces: { notes: [nuts], why: "changed" },
    });
    expect(yield* notesIn(group)).toEqual(["Leo can't eat nuts or eggs."]);

    const both = yield* save(main, "Leo can't eat eggs, and the trip is on Friday.", {
      replaces: { notes: [changed, surprise], why: "changed" },
    });
    expect(yield* notesIn(group)).toEqual([]);

    yield* endLook(look.threadId);
    const again = yield* lookAfter(group, "And drinks?");
    yield* showCardTool.run({ why, from: [{ kind: "note", id: both }] }, using(again.threadId));
    const second = yield* theCard;
    yield* allows(second);
    yield* reaches(group, second, "done");
    expect(yield* notesIn(group)).toHaveLength(1);
    yield* stopSharing.run({ kind: "note", id: both, group: "the lims" }, using(main));
    expect(yield* notesIn(group)).toEqual([]);

    const said = yield* save(group, "Cy brings the cake.");
    expect(
      yield* failure(stopSharing.run({ kind: "note", id: said, group: "The Lims" }, using(main))),
    ).toContain("stays with it");
    expect(yield* notesIn(group)).toEqual(["Cy brings the cake."]);
  }).pipe(Effect.provide(Services)),
);

it.live("shares only the new words, once, when the owner changes a card about a note", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const note = yield* save(main, "Leo is 3 and allergic to nuts.");
    const look = yield* lookAfter(group, "How old is Leo?");
    yield* showCardTool.run({ why, from: [{ kind: "note", id: note }] }, using(look.threadId));
    const { held } = yield* updateCard.run(
      { card: yield* theCard, words: "Leo is 3." },
      using(main),
    );

    yield* allows(held);
    yield* reaches(group, held, "done");
    expect(yield* toldGroup).toContain("Leo is 3.");
    expect(yield* everythingSaidIn(group)).not.toContain("nuts");
    expect(yield* notesIn(group)).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("needs words for anything but one note", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const [event] = yield* createEvent(main, clinic);
    const look = yield* lookAfter(group, "Dinner?");

    expect(
      yield* failure(
        showCardTool.run(
          { why, from: [{ kind: "event", id: event?.id ?? "" }] },
          using(look.threadId),
        ),
      ),
    ).toContain("Write the words");
    expect(yield* openHeld()).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("lets a group see nothing when the event changed after the owner saw it", () =>
  Effect.gen(function* () {
    const { group, card, event } = yield* withACard;
    expect(yield* answers(card, "always")).toBe(true);
    yield* updateEvent(main, event, { title: "Fertility clinic, second visit" });
    expect(yield* answers(card, "record")).toBe(true);
    yield* TestClock.withLive(Effect.sleep(Duration.millis(50)));
    yield* TestClock.adjust("1 second");
    yield* reaches(group, card, "outdated");

    expect(yield* seenIn(group)).toEqual([]);
    expect(yield* startedIn("shared-automation")).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("never offers it for an email, or for more than one thing", () =>
  Effect.gen(function* () {
    const group = yield* theLims;
    const [event] = yield* createEvent(main, clinic);
    const note = yield* save(main, "Leo can't eat nuts.");
    const look = yield* lookAfter(group, "Dinner?");
    yield* showCardTool.run(
      {
        words,
        why,
        from: [
          { kind: "event", id: event?.id ?? "" },
          { kind: "note", id: note },
        ],
      },
      using(look.threadId),
    );
    const two = yield* theCard;
    const email = yield* hold(
      { threadId: main, callId: "email" },
      {
        kind: "share",
        group: { threadId: group, name: "The Lims" },
        words,
        why,
        from: [{ kind: "email", id: "ana@example.com/1", version: "1" }],
        record: null,
        until: null,
      },
    );

    for (const card of [two, email]) {
      expect(yield* answers(card, "always")).toBe(false);
      expect(yield* answers(card, "record")).toBe(false);
      expect(yield* stateOf(group, card)).toBe("waiting");
    }
  }).pipe(Effect.provide(Services)),
);
