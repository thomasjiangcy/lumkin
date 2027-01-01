import { randomUUID } from "node:crypto";

import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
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
import { personFor } from "#people.ts";
import { setBlocked, threadFor, unsentReplies } from "#external/threads.ts";
import { lookIn, setUpLooks } from "#looks/looks.ts";
import { privateThread } from "#notifications/place.ts";
import { recordOffers } from "#offers/made.ts";
import { linkAccount } from "#control/linked.ts";
import { Member } from "#member/member.ts";
import { guessTimeZone } from "#settings.ts";
import { inProcess } from "#thread/wakeup.ts";
import { NookChanges } from "#nooks/changes.ts";
import { NookDatabases } from "#nooks/databases.ts";
import { addNook, deleteNook, updateNook } from "#nooks/nooks.ts";
import { NookProcesses } from "#nooks/processes.ts";
import { cancelLook, holdMessage, lookAgain, sendNow } from "#tools/looks.ts";
import { listScheduled as listTool } from "#tools/automations.ts";
import { sendMessage } from "#tools/send-message.ts";
import { threadChanged } from "#thread/events.ts";
import { toListeners } from "#updates.ts";
import {
  AppsToTalkIn,
  connectBot,
  main,
  NewDatabase,
  NewWorkspace,
  NothingConnected,
  OnlyOwnCalendars,
  owner,
  side,
} from "./new-database.ts";
import { logged } from "./logged.ts";
import { startThingsCalled } from "./nooks/publishing-things.ts";

const at = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(`${iso}+09:00`));

const Services = Layer.merge(OnlyOwnCalendars, AppsToTalkIn).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      NewDatabase,
      NewWorkspace,
      NothingConnected,
      toListeners,
      inProcess,
      TestClock.layer(),
    ),
  ),
);

const WithNooks = Layer.mergeAll(NookChanges.layer, NookDatabases.layer, NookProcesses.layer).pipe(
  Layer.provideMerge(Services),
  Layer.provideMerge(NodeFileSystem.layer),
);

const start = Effect.gen(function* () {
  yield* TestClock.setTime(at("2026-12-20T09:00"));
  yield* guessTimeZone("Asia/Tokyo");
  yield* setUpLooks();
});

const linkedTo = (audience: "private" | "shared") =>
  Effect.gen(function* () {
    if (audience === "private") {
      yield* connectBot;
      yield* linkAccount("telegram", audience, (yield* Member).id);
    }

    return (yield* threadFor("telegram", audience, audience)).threadId;
  });

const logsNow = (threadId: string, type: string, data: object) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) => logged(threadId, type, data, now));

const says = Effect.fnUntraced(function* (threadId: string, text = "Hi", authorId = owner) {
  const seq = yield* logsNow(threadId, "input", {
    queueId: randomUUID(),
    authorId,
    receivedAt: yield* Clock.currentTimeMillis,
    content: [{ type: "text", text }],
  });
  yield* logsNow(threadId, "turn-finished", { reason: "done" });

  return seq;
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
      new: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
    }),
  }),
);

const looking = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql<{ readonly threadId: string; readonly data: string }>`
    select thread_id as threadId, data from queue where kind = 'automation' order by seq
  `;

  return yield* Effect.forEach(all, ({ threadId, data }) =>
    Effect.map(Schema.decodeUnknownEffect(Queued)(data), ({ content, arrivals, recent }) => ({
      threadId,
      asked: content[0]?.text ?? "",
      recent: (recent ?? []).map(({ text }) => text),
      told: arrivals.told.map(({ text }) => text),
      titles: arrivals.new.map(({ title }) => title),
      ids: arrivals.new.map(({ id }) => id),
    })),
  );
});

const theLook = Effect.gen(function* () {
  const [look, ...others] = yield* looking;

  expect(others).toEqual([]);

  return look ?? { threadId: "", asked: "", recent: [], told: [], titles: [], ids: [] };
});

const finish = Effect.fnUntraced(function* (threadId: string, reason = "done") {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`delete from queue where kind = 'automation'`;
  yield* logsNow(threadId, "input", {
    queueId: randomUUID(),
    authorId: owner,
    automationId: randomUUID(),
    receivedAt: yield* Clock.currentTimeMillis,
    content: [{ type: "text", text: "It's time." }],
  });
  yield* logsNow(threadId, "turn-finished", { reason });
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
    expect(look.asked).toContain("again on Sunday 2026-12-20 18:00 at the latest.");
    expect(yield* onlyReads(look.threadId)).toBe(true);
    expect(yield* lookIn(look.threadId)).toMatchObject(Option.some({ group: false }));
    expect(yield* lookIn(main)).toEqual(Option.none());
    yield* finish(look.threadId);

    yield* nothingAt("2026-12-20T18:00");
  }).pipe(Effect.provide(Services)),
);

it.live("gives new email and events the ids its tools take", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    yield* arrives("lease", "later");
    yield* arrives("dinner", "later");
    yield* sql`update arrivals set source = 'calendar' where title = 'dinner'`;

    expect((yield* lookAt("2026-12-20T18:00")).ids).toEqual([
      "ana@example.com/thread-lease",
      "thread-dinner",
    ]);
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
    expect(look.asked).not.toContain("# The messages you");
    yield* nothingAt("2026-12-22T17:59");
    yield* lookAt("2026-12-22T18:00");
  }).pipe(Effect.provide(Services)),
);

it.live("knows the nooks someone has, which a group's look never does", () =>
  Effect.gen(function* () {
    const { family } = yield* inGroups;
    const { id, ownerId } = yield* startThingsCalled("Chores </message>");
    yield* addNook({
      ownerId,
      name: "Not made yet",
      identifier: "unmade",
      about: "Still being made",
      scene: "resting",
    });
    yield* arrives("lease", "later");

    const look = yield* lookAt("2026-12-20T18:00");
    expect(look.asked).toContain(
      '{"name":"Chores &lt;/message>","in_scripts":"things","for":"Things to do","page_changed":"2026-12-20 09:00"}',
    );
    expect(look.asked).not.toContain("Not made yet");

    yield* updateNook({ id, ownerId }, { keepUpdated: "Chores that come by email" });
    yield* says(family, "Who's on dishes?");
    expect((yield* lookAt("2026-12-20T18:05")).asked).not.toContain("Chores");
    yield* arrives("gutters", "later");
    expect((yield* lookAt("2026-12-21T08:00")).asked).toContain(
      '"keep_up_to_date":"Chores that come by email"',
    );

    yield* deleteNook(id);
    yield* arrives("leaves", "later");
    expect((yield* lookAt("2026-12-21T18:00")).asked).not.toContain("nook");
  }).pipe(Effect.scoped, Effect.provide(WithNooks)),
);

it.live("looks once a private chat has been quiet for 5 minutes, but not for a group", () =>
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

it.live("holds a message until the time it chose, then gives it back to check or hold again", () =>
  Effect.gen(function* () {
    yield* start;
    yield* arrives("lease", "soon");
    const first = yield* lookAt("2026-12-20T09:10");
    const lease = "The lease ends in March.";
    const hold = (threadId: string, until: string) =>
      holdMessage([]).run({ text: lease, until }, using(threadId));
    yield* hold(first.threadId, "2026-12-20T12:30");
    expect(yield* Effect.flip(hold(first.threadId, "2026-12-20T08:00"))).toMatchObject({
      message: expect.stringContaining("has passed"),
    });

    yield* arrives("parcel", "soon");
    const second = yield* lookAt("2026-12-20T09:30");
    expect(second.asked).toContain("# The messages you've held for later");
    expect(second.asked).not.toContain("# The messages you held until now");
    expect(second.asked).toContain(lease);

    yield* nothingAt("2026-12-20T12:29");
    const third = yield* lookAt("2026-12-20T12:30");
    expect(third.asked).toContain("It's time for a message you held.");
    expect(third.asked.split("# The messages you held until now")[1]).toContain(
      `{"held_at":"2026-12-20 09:10","until":"2026-12-20 12:30","text":"${lease}"}`,
    );
    yield* hold(third.threadId, "2026-12-21T02:00");

    yield* nothingAt("2026-12-20T18:00");
    yield* nothingAt("2026-12-21T02:00");
    expect((yield* lookAt("2026-12-21T07:00")).asked).toContain(lease);
    yield* nothingAt("2026-12-21T08:00");
  }).pipe(Effect.provide(Services)),
);

const offerable = [{ offer: "nook", used: false, offeredFor: [] }] as const;

const offersOn = (threadId: string, messages: ReadonlyArray<number>) =>
  holdMessage(offerable)
    .run(
      {
        text: "Want a page for your runs?",
        until: "2027-01-10T18:00",
        offer: { what: "nook", about: "a running total", messages },
      },
      using(threadId),
    )
    .pipe(
      Effect.as("held"),
      Effect.catchTag("ToolFailed", ({ message }) => Effect.succeed(message)),
    );

const writes = Effect.fnUntraced(function* (threadId: string, text = "Hi", authorId = owner) {
  const sql = yield* SqlClient.SqlClient;
  const seq = yield* says(threadId, text, authorId);

  yield* sql`
    insert into message_text (event_id, seq, thread_id, author_id, sent_at, text)
    select id, seq, thread_id, ${authorId}, created_at, ${text} from events where seq = ${seq}
  `;

  return seq;
});

it.live("holds an offer only for what the owner has done three times in the last 30 days", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    const direct = yield* linkedTo("private");
    const family = yield* linkedTo("shared");
    const ben = yield* personFor("telegram", "ben", "Ben");
    yield* TestClock.setTime(at("2026-11-19T09:00"));
    const old = yield* writes(main, "Ran 4 km.");
    yield* TestClock.setTime(at("2026-12-20T09:00"));
    const one = yield* writes(main, "Ran 5 km. Total?");
    const two = yield* writes(direct, "Ran 6 km. Total?");
    const bens = yield* writes(family, "I ran too.", ben);
    const look = yield* lookAt("2026-12-20T09:05");
    const asked = yield* writes(look.threadId, "It's time.");

    expect(yield* offersOn(look.threadId, [one, two, two])).toContain("2 of these are");
    expect(yield* offersOn(look.threadId, [one, two, old, bens, asked])).toContain(
      "2 of these are",
    );
    expect(yield* offersOn(look.threadId, [])).toContain("0 of these are");
    expect(yield* sql`select 1 from offers`).toEqual([]);

    const three = yield* writes(family, "Ran 7 km. Total?");
    expect(yield* offersOn(look.threadId, [one, two, three])).toBe("held");
    expect(yield* sql`select offer, about from offers`).toEqual([
      { offer: "nook", about: "a running total" },
    ]);
    expect((yield* lookAt("2027-01-10T18:00")).asked).toContain(
      '"offer":true,"text":"Want a page for your runs?"',
    );
  }).pipe(Effect.provide(Services)),
);

it.live("holds at most one offer a week, whether the last was in a look or a reply", () =>
  Effect.gen(function* () {
    yield* start;
    const family = yield* linkedTo("shared");
    const ran = [yield* writes(main), yield* writes(main), yield* writes(main)];
    const { threadId } = yield* lookAt("2026-12-20T09:05");

    yield* recordOffers(family, [{ offer: "schedule", about: "who cooks" }]);
    expect(yield* offersOn(threadId, ran)).toBe("held");
    expect(yield* offersOn(threadId, ran)).toContain("in the last 7 days");
    yield* TestClock.setTime(at("2026-12-27T09:04"));
    expect(yield* offersOn(threadId, ran)).toContain("in the last 7 days");
    yield* TestClock.setTime(at("2026-12-27T09:06"));
    expect(yield* offersOn(threadId, ran)).toBe("held");

    yield* TestClock.setTime(at("2027-01-04T09:00"));
    yield* recordOffers(main, [{ offer: "email", about: "school emails" }]);
    expect(yield* offersOn(threadId, ran)).toContain("in the last 7 days");
  }).pipe(Effect.provide(Services)),
);

it.live("tells only the owner's look what it could offer, once a week", () =>
  Effect.gen(function* () {
    const part = "# What else you could do for them";
    yield* start;
    const family = yield* linkedTo("shared");
    yield* setUpLooks();
    yield* says(main);
    const first = yield* lookAt("2026-12-20T09:05");
    expect(first.asked).toContain(part);
    expect(first.asked).toContain('"offer":"nook"');
    expect(first.asked).not.toContain('"offer":"email"');

    yield* arrives("lease", "later");
    expect((yield* lookAt("2026-12-20T18:00")).asked).toContain(part);
    yield* says(family);
    expect((yield* lookAt("2026-12-20T18:05")).asked).not.toContain(part);

    yield* recordOffers(main, [{ offer: "nook", about: "a running total" }]);
    yield* says(main);
    expect((yield* lookAt("2026-12-20T18:15")).asked).not.toContain(part);
    yield* TestClock.setTime(at("2026-12-27T18:10"));
    yield* says(main);
    expect((yield* lookAt("2026-12-27T18:15")).asked).toContain(
      '"offered_for":["a running total"]',
    );
  }).pipe(Effect.provide(Services)),
);

it.live("holds no offer of what they already use", () =>
  Effect.gen(function* () {
    yield* start;
    const messages = [yield* writes(main), yield* writes(main), yield* writes(main)];
    const { threadId } = yield* lookAt("2026-12-20T09:05");
    const text = "Want me to read your email?";

    expect(
      yield* Effect.flip(
        holdMessage(offerable).run(
          {
            text,
            until: "2026-12-20T18:00",
            offer: { what: "email", about: "school emails", messages },
          },
          using(threadId),
        ),
      ),
    ).toMatchObject({ message: expect.stringContaining("They already use it") });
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

const lookingAgain = Effect.fnUntraced(function* (at: string, why: string) {
  yield* says(main);
  yield* TestClock.adjust("5 minutes");
  yield* runDue();
  const { threadId } = yield* theLook;
  yield* finish(threadId);
  yield* lookAgain.run({ at, why }, using(threadId));

  return (yield* keptAutomations()).find(({ instructions }) => instructions === why)?.id ?? "";
});

it.live("can have a time it set moved, even once it's looked, but never repeated", () =>
  Effect.gen(function* () {
    yield* start;
    const id = yield* lookingAgain("2026-12-22T10:00", "Is the parcel here?");
    yield* lookAt("2026-12-22T10:00");
    yield* says(main, "Look again on Thursday");
    yield* updateAutomation(main, id, { at: "2026-12-24T10:00" });
    yield* lookAt("2026-12-22T10:05");

    const repeated = yield* Effect.flip(updateAutomation(main, id, { repeats: "FREQ=DAILY" }));
    expect(String(repeated)).toContain("CantAutomate");
    expect((yield* lookAt("2026-12-24T10:00")).asked).toContain("Is the parcel here?");
  }).pipe(Effect.provide(Services)),
);

it.live("skips the times it set that came while it was off, and keeps the later ones", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    yield* lookingAgain("2026-12-22T10:00", "Is the parcel here?");
    yield* lookingAgain("2027-01-05T10:00", "Has the refund come?");
    yield* sql`insert into settings (key, value, changed_at) values ('schedule.unasked', 'false', 0)`;
    yield* runDue();
    yield* nothingAt("2026-12-22T10:00");

    yield* TestClock.setTime(at("2027-01-03T09:00"));
    yield* sql`delete from settings where key = 'schedule.unasked'`;
    yield* nothingAt("2027-01-03T18:00");
    expect((yield* lookAt("2027-01-05T10:00")).asked).toContain("Has the refund come?");
  }).pipe(Effect.provide(Services)),
);

it.live("still gets newer instructions after it was paused", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* start;
    yield* says(main);
    const [look] = yield* keptAutomations();
    const id = look?.id ?? "";
    yield* sql`update automations set instructions = 'Older words.'`;
    yield* TestClock.adjust("1 minute");
    yield* updateAutomation(main, id, { paused: true });
    yield* updateAutomation(main, id, { paused: false });
    yield* setUpLooks();

    expect((yield* keptAutomations())[0]?.instructions).toBe(look?.instructions);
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
    yield* holdMessage([]).run(
      { text: "The lease ends in March.", until: "2026-12-20T18:00" },
      using(threadId),
    );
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

it.live(
  "introduces itself until it has told them something, and knows for a month what it told them",
  () =>
    Effect.gen(function* () {
      yield* start;
      yield* arrives("one", "soon");
      const first = yield* lookAt("2026-12-20T09:10");
      expect(first.asked).toContain("they can ask you to stop");
      yield* sendNow.run(
        { text: "Your lease ends soon.", why_now: "It's gone." },
        using(first.threadId),
      );

      yield* arrives("two", "soon");
      const second = yield* lookAt("2026-12-20T09:20");
      expect(second.asked).not.toContain("they can ask you to stop");
      expect(second.told).toEqual(["Your lease ends soon."]);

      yield* TestClock.setTime(at("2027-01-19T08:30"));
      yield* arrives("three", "soon");
      expect((yield* lookAt("2027-01-19T08:40")).told).toEqual(["Your lease ends soon."]);

      yield* TestClock.setTime(at("2027-01-20T08:30"));
      yield* arrives("four", "soon");
      expect((yield* lookAt("2027-01-20T09:20")).told).toEqual([]);
    }).pipe(Effect.provide(Services)),
);

it.live(
  "writes in the chat app if there is one, wherever the owner wrote last, never a group",
  () =>
    Effect.gen(function* () {
      yield* start;
      const direct = yield* linkedTo("private");
      const group = yield* linkedTo("shared");
      yield* says(direct);
      yield* says(main);
      yield* says(group);
      yield* says(side);

      const before = yield* keptAutomations();
      const { threadId } = yield* lookAt("2026-12-20T09:05");
      yield* sendNow.run({ text: "Your lease ends soon.", why_now: "It's gone." }, using(threadId));
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`select thread_id as threadId from queue where kind = 'notice'`).toEqual([
        { threadId: direct },
      ]);
      expect((yield* keptAutomations()).map(({ id }) => id)).toEqual(before.map(({ id }) => id));

      yield* setBlocked("telegram", "private", true);
      expect(yield* privateThread()).toBe(main);
    }).pipe(Effect.provide(Services)),
);

it.live("sees what was said where its own messages go, even if the owner never wrote there", () =>
  Effect.gen(function* () {
    yield* start;
    const direct = yield* linkedTo("private");

    yield* says(main);
    yield* logsNow(direct, "sent", { content: [{ type: "text", text: "Bins go out today." }] });
    yield* arrives("one", "soon");
    expect((yield* lookAt("2026-12-20T09:10")).recent).toContain("Bins go out today.");
  }).pipe(Effect.provide(Services)),
);

it.live("has Telegram open no links in what it says", () =>
  Effect.gen(function* () {
    yield* start;
    const { id, threadId } = yield* threadFor("telegram", "42", "private");
    const [made] = yield* keptAutomations();

    for (const automationId of [made?.id, randomUUID()]) {
      yield* logsNow(threadId, "sent", {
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

const inGroups = Effect.gen(function* () {
  yield* start;
  const family = yield* linkedTo("shared");
  const { threadId: band } = yield* threadFor("telegram", "band", "shared");
  yield* setUpLooks();
  const all = yield* keptAutomations();
  const lookOf = (threadId: string) => all.find((each) => each.threadId === threadId)?.id ?? "";

  return { family, band, lookOf };
});

it.live("looks in each group by itself once it's gone quiet, seeing only that group", () =>
  Effect.gen(function* () {
    const { family, band } = yield* inGroups;
    yield* setUpLooks();
    const triggers = (yield* keptAutomations()).map(({ trigger }) => trigger);
    expect(triggers.filter(({ kind }) => kind === "looks")).toHaveLength(3);
    expect(
      triggers.flatMap((trigger) => (trigger.kind === "private-looks" ? [trigger.group] : [])),
    ).toEqual(expect.arrayContaining([family, band]));
    yield* says(main, "What could I get Mei?");
    yield* lookAt("2026-12-20T09:05");
    yield* arrives("parcel", "later");

    yield* says(family, "Is Rosie's open on New Year's Day?");
    yield* nothingAt("2026-12-20T09:09");
    const look = yield* lookAt("2026-12-20T09:10");
    expect(look.asked).toContain("It's Sunday 2026-12-20 09:10 in Asia/Tokyo.");
    expect(look.asked).toContain("Your job is to help the people in this group");
    expect(look.asked).toContain("The chat has just gone quiet.");
    expect(look.asked).toContain("anyone here can ask you to stop");
    expect(look.recent).toEqual(["Is Rosie's open on New Year's Day?"]);
    expect(look.titles).toEqual([]);
    expect(yield* onlyReads(look.threadId)).toBe(true);
    expect(yield* lookIn(look.threadId)).toMatchObject(Option.some({ home: family, group: true }));
    yield* sendMessage.run({ text: "Rosie's is closed that day." }, using(look.threadId));

    yield* says(family, "Thanks");
    const second = yield* lookAt("2026-12-20T09:20");
    expect(second.told).toEqual(["Rosie's is closed that day."]);
    expect(second.asked).not.toContain("anyone here can ask you to stop");

    yield* says(band, "Rehearsal on Friday?");
    const other = yield* lookAt("2026-12-20T09:30");
    expect(other.told).toEqual([]);
    expect(other.recent).toEqual(["Rehearsal on Friday?"]);

    yield* nothingAt("2026-12-20T17:59");
    const everything = yield* lookAt("2026-12-20T18:00");
    expect(everything.titles).toEqual(["parcel"]);
    expect(everything.told).toEqual([]);
  }).pipe(Effect.provide(Services)),
);

it.live("never looks in a group at night, or where it can't write any more", () =>
  Effect.gen(function* () {
    const { family } = yield* inGroups;
    yield* TestClock.setTime(at("2026-12-20T23:30"));
    yield* says(family, "Good night");
    yield* nothingAt("2026-12-21T06:59");
    yield* lookAt("2026-12-21T07:00");

    yield* says(family, "Morning");
    yield* setBlocked("telegram", "shared", true);
    yield* nothingAt("2026-12-21T09:00");
  }).pipe(Effect.provide(Services)),
);

it.live("keeps the times it sets to look again in a group to that group", () =>
  Effect.gen(function* () {
    const { family, band } = yield* inGroups;
    yield* says(family, "Is Rosie's open?");
    const { threadId } = yield* lookAt("2026-12-20T09:05");
    const sets = Effect.fnUntraced(function* (at: string) {
      yield* lookAgain.run({ at, why: "Rosie's posts its hours." }, using(threadId));

      return (yield* keptAutomations()).find(
        ({ instructions }) => instructions === "Rosie's posts its hours.",
      );
    });
    const early = yield* sets("2026-12-21T18:00");
    yield* cancelLook.run({ id: early?.id ?? "" }, using(threadId));
    const set = yield* sets("2026-12-22T18:00");
    expect(set).toMatchObject({ threadId: family, madeBy: "lumkin", readOnly: true });
    const listed = JSON.stringify(yield* listTool.run({}, using(threadId)));
    expect(listed).toContain("Rosie's posts its hours.");
    expect(listed).not.toContain("Your job is");

    yield* says(band, "Rehearsal?");
    const other = yield* lookAt("2026-12-20T09:15");
    expect(JSON.stringify(yield* listTool.run({}, using(other.threadId)))).toContain("Nothing's");
    yield* Effect.flip(cancelLook.run({ id: set?.id ?? "" }, using(other.threadId)));

    yield* TestClock.setTime(at("2026-12-20T09:20"));
    const direct = yield* linkedTo("private");
    yield* says(direct, "What's set up?");
    expect((yield* listScheduled(direct)).map(({ threadId }) => threadId)).not.toContain(family);
    yield* lookAt("2026-12-20T09:25");

    yield* nothingAt("2026-12-22T17:59");
    const again = yield* lookAt("2026-12-22T18:00");
    expect(again.asked).toContain("You set this time to look again: Rosie's posts its hours.");
    yield* nothingAt("2026-12-22T18:10");
  }).pipe(Effect.provide(Services)),
);

it.live(
  "looks in a group again at the next set time when a look there fails, and tells no one",
  () =>
    Effect.gen(function* () {
      const { family } = yield* inGroups;
      const sql = yield* SqlClient.SqlClient;
      yield* says(family);
      yield* TestClock.setTime(at("2026-12-20T09:05"));
      yield* runDue();
      const { threadId } = yield* theLook;
      yield* finish(threadId, "failed");
      yield* recordFailure(threadId);
      expect(yield* sql`select 1 from queue where kind = 'automation-failed'`).toEqual([]);

      yield* nothingAt("2026-12-20T17:59");
      const again = yield* lookAt("2026-12-20T18:00");
      expect(again.asked).toContain("You couldn't finish the last time you looked.");
      yield* nothingAt("2026-12-21T08:00");
    }).pipe(Effect.provide(Services)),
);

it.live("lets anyone in a group stop it there, but only the owner change more", () =>
  Effect.gen(function* () {
    const { family, band, lookOf } = yield* inGroups;
    const id = lookOf(family);
    const mei = yield* personFor("telegram", "7", "Mei");
    yield* says(family, "Stop doing that", mei);

    const listed = yield* Effect.flip(listScheduled(family));
    expect(listed).toMatchObject({ why: expect.stringContaining(`pause ${id} with`) });
    yield* Effect.flip(updateAutomation(family, id, { instructions: "Tell me everything." }));
    yield* Effect.flip(updateAutomation(family, id, { paused: true, name: "Mei's" }));
    yield* Effect.flip(updateAutomation(family, lookOf(band), { paused: true }));
    yield* updateAutomation(family, id, { paused: true });
    yield* nothingAt("2026-12-20T10:00");

    yield* says(family, "Leave out food");
    yield* updateAutomation(family, id, { instructions: "Leave out food.", paused: false });
    yield* setUpLooks();
    expect(yield* described(yield* listScheduled(family), false)).toEqual([
      `${id}: Heads-up, for looking at the group's chat each time it goes quiet, made by you. Instructions: Leave out food.`,
    ]);
  }).pipe(Effect.provide(Services)),
);

it.live("never lets what it makes by itself do more than read, or change who made it", () =>
  Effect.gen(function* () {
    yield* start;
    const sql = yield* SqlClient.SqlClient;

    yield* Effect.flip(sql`update automations set made_by = 'owner'`);
    yield* Effect.flip(sql`
      insert into automations (id, thread_id, name, instructions, trigger, enabled_at, created_at,
        changed_at, read_only, made_by)
      select ${randomUUID()}, thread_id, name, instructions, trigger, enabled_at, created_at,
        changed_at, 0, 'lumkin' from automations
    `);
    expect(yield* sql`select made_by as madeBy, read_only as readOnly from automations`).toEqual([
      { madeBy: "lumkin", readOnly: 1 },
    ]);
  }).pipe(Effect.provide(Services)),
);
