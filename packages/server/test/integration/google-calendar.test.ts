import { expect, it } from "@effect/vitest";
import { ConfigProvider, DateTime, Duration, Effect, Layer, Redacted, Ref } from "effect";
import { HttpServer } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { everyDate } from "#calendar/events.ts";
import { CalendarServices } from "#calendar/services.ts";
import { CalendarSync } from "#calendar/sync.ts";
import { howToAllow } from "#connections/connectors.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { googleCalendars } from "#google/calendars.ts";
import { recordReceived, threadFor } from "#external/threads.ts";
import { ownerId } from "#people.ts";
import { guessTimeZone } from "#settings.ts";
import { inProcess } from "#thread/wakeup.ts";
import {
  answerInvitation,
  groupCalendar,
  listCalendars,
  ownCalendar,
  setMainCalendar,
  shareCalendar,
} from "#tools/calendar.ts";
import { createEventReminder, listScheduled } from "#tools/automations.ts";
import { toListeners } from "#updates.ts";
import {
  AsJson,
  collect,
  Collector,
  everythingIn,
  logsIn,
  sendingTo,
  spansIn,
  valueOf,
} from "./collector.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import {
  dateId,
  type GoogleCalendarApi,
  startGoogleCalendar,
} from "./connections/google-calendar-api.ts";
import { eventually } from "./home.ts";
import { main, NewDatabase } from "./new-database.ts";
import { says } from "./saying.ts";

const returnAddress = "http://localhost/connections/google/finish";
const ana = "ana@example.com";
const bo = "bo@example.com";

const said = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("");

const context = { threadId: main, callId: "call" };
const [create, list, update, remove] = ownCalendar;

const add = (given: Parameters<typeof create.run>[0]) =>
  Effect.map(create.run(given, context), said);
const listed = (given: Parameters<typeof list.run>[0] = {}) =>
  Effect.map(list.run(given, context), said);
const change = (given: Parameters<typeof update.run>[0]) =>
  Effect.map(update.run(given, context), said);
const drop = (given: Parameters<typeof remove.run>[0]) =>
  Effect.map(remove.run(given, context), said);
const why = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.flip(effect), (error) => (error instanceof Error ? error.message : ""));

const events = (listed: string) =>
  listed
    .split("\n")
    .filter((line) => /^[0-9a-f-]{36}/.test(line))
    .map((line) => line.replace(/^[0-9a-f-]{36}( on [^:]+(:\d\d)?)?: /, ""));
const idOf = (listed: string, title: string) => {
  const line = listed.split("\n").find((line) => line.includes(title)) ?? "";

  return /[0-9a-f-]{36}/.exec(line)?.[0] ?? "";
};

const signInAs = (email: string, refused?: RegExp) =>
  Effect.gen(function* () {
    const { signIn, finish } = yield* Google;

    return yield* finish(
      yield* consent((yield* signIn(returnAddress)).url, email, refused && { refused }),
    );
  });

const at = (time: string) => ({ dateTime: `${time}:00`, timeZone: "Asia/Tokyo" });

const withCalendars = <A, E, R>(
  test: (google: GoogleCalendarApi) => Effect.Effect<A, E, R>,
  lumkinUrl = "http://localhost",
) =>
  Effect.gen(function* () {
    const { url } = yield* startGoogleApi(returnAddress);
    const google = yield* startGoogleCalendar(url);

    google.has(ana, [
      { id: "holidays", summary: "Holidays", accessRole: "reader" },
      { id: ana, summary: ana, accessRole: "owner", primary: true },
      { id: "old", summary: "Old", accessRole: "owner", hidden: true },
    ]);
    google.put(ana, {
      id: "dentist",
      summary: "Dr Tan, cleaning",
      location: "Ebisu",
      start: at("2026-12-25T15:00"),
      end: at("2026-12-25T16:00"),
    });
    google.put("holidays", {
      id: "newyear",
      summary: "New Year's Day",
      start: { date: "2027-01-01" },
      end: { date: "2027-01-02" },
      transparency: "transparent",
    });
    google.put("old", {
      id: "old",
      summary: "Hidden",
      start: at("2026-12-26T15:00"),
      end: at("2026-12-26T16:00"),
    });

    yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-22T07:00:00Z")));

    return yield* Effect.gen(function* () {
      yield* guessTimeZone("Asia/Tokyo");
      yield* Effect.flatMap(GoogleSetup, ({ saveClient }) =>
        saveClient({ clientId: client.clientId, secret: Redacted.make(client.secret) }),
      );

      return yield* test(google);
    }).pipe(
      Effect.provide(
        CalendarSync.layer.pipe(
          Layer.provideMerge(CalendarServices.layerFrom(googleCalendars)),
          Layer.provide(
            ConfigProvider.layerAdd(ConfigProvider.fromUnknown({ LUMKIN_URL: lumkinUrl }), {
              asPrimary: true,
            }),
          ),
          Layer.provide(FetchHttpClient.layer),
          Layer.provideMerge(Layer.fresh(Google.layer)),
          Layer.provideMerge(googleSetupAt(url, "http://127.0.0.1:9/mcp", google.url)),
          Layer.provideMerge(Layer.mergeAll(NewDatabase, toListeners, inProcess)),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()));

const later = TestClock.adjust(Duration.minutes(2));

it.live("copies a person's calendars in, but not hidden ones, and keeps them current", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      expect(yield* listed()).toBe("Nothing found.");
      yield* signInAs(ana);

      expect(events(yield* listed())).toEqual([
        `Dr Tan, cleaning, Fri 2026-12-25T15:00 to 16:00, at Ebisu, on the ${ana} calendar from Google`,
        "New Year's Day, all day Fri 2027-01-01, on the Holidays calendar from Google, takes up no time",
      ]);
      const id = idOf(yield* listed(), "Dr Tan");

      google.change(ana, "dentist", { start: at("2026-12-28T10:00"), end: at("2026-12-28T11:00") });
      google.remove("holidays", "newyear");
      google.put(ana, {
        id: "lunch",
        summary: "Lunch",
        start: at("2026-12-24T12:00"),
        end: at("2026-12-24T13:00"),
      });
      yield* later;

      const after = yield* listed();
      expect(events(after)).toEqual([
        `Lunch, Thu 2026-12-24T12:00 to 13:00, on the ${ana} calendar from Google`,
        `Dr Tan, cleaning, Mon 2026-12-28T10:00 to 11:00, at Ebisu, on the ${ana} calendar from Google`,
      ]);
      expect(idOf(after, "Dr Tan")).toBe(id);

      google.remove(ana, "lunch");
      google.forgetBookmarks();
      yield* later;

      expect(events(yield* listed())).toHaveLength(1);
      expect(idOf(yield* listed(), "Dr Tan")).toBe(id);
    }),
  ),
);

it.live("notes what other people add, change and remove, but not the owner or a feed", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const arrived = sql`select sender, title, text from arrivals order by rowid`;
      const on = (day: string) => ({ start: at(`${day}T12:00`), end: at(`${day}T13:00`) });
      const theirs = { creator: { email: bo } };
      google.put(ana, { id: "known", summary: "Known", ...on("2026-12-26"), ...theirs });
      yield* signInAs(ana);
      yield* listed();
      expect(yield* arrived).toEqual([]);

      google.put(ana, { id: "lunch", summary: "Lunch", ...on("2026-12-24"), ...theirs });
      google.put(ana, { id: "gym", summary: "Gym", ...on("2026-12-24"), creator: { email: ana } });
      google.put(ana, { id: "past", summary: "Past", ...on("2026-12-01"), ...theirs });
      google.put("holidays", { id: "eve", summary: "Eve", ...on("2026-12-31"), ...theirs });
      google.change(ana, "known", { ...on("2026-12-27"), location: "Ebisu" });
      yield* later;
      yield* listed();
      google.remove(ana, "lunch");
      google.change(ana, "gym", on("2026-12-25"));
      yield* later;
      yield* listed();
      yield* later;
      yield* listed();

      const from = { sender: bo };
      expect(yield* arrived).toEqual([
        {
          ...from,
          title: "Known",
          text: "Changed event, 2026-12-27T12:00 to 2026-12-27T13:00 Asia/Tokyo, at Ebisu",
        },
        {
          ...from,
          title: "Lunch",
          text: "New event, 2026-12-24T12:00 to 2026-12-24T13:00 Asia/Tokyo",
        },
        {
          ...from,
          title: "Lunch",
          text: "Removed or cancelled, 2026-12-24T12:00 to 2026-12-24T13:00 Asia/Tokyo",
        },
      ]);
    }),
  ),
);

it.live("says nothing when only the owner's own answer to one date changed", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const invited = (answer: string) => ({
        organizer: { email: "cy@example.com" },
        creator: { email: "cy@example.com" },
        attendees: [{ email: ana, self: true, responseStatus: answer }],
      });
      const date = (day: string, answer: string, starts = "10:00", ends = "10:30") =>
        google.change(ana, dateId("standup", `${day}T01:00:00Z`), {
          start: at(`${day}T${starts}`),
          end: at(`${day}T${ends}`),
          ...invited(answer),
        });
      const news = Effect.gen(function* () {
        yield* TestClock.adjust(Duration.minutes(2));
        yield* listed();

        return yield* sql`select text from arrivals`;
      });
      google.put(ana, {
        id: "standup",
        summary: "Standup",
        start: at("2026-12-21T10:00"),
        end: at("2026-12-21T10:30"),
        recurrence: ["RRULE:FREQ=DAILY"],
        ...invited("needsAction"),
      });
      date("2026-12-24", "needsAction", "11:00", "11:30");
      yield* signInAs(ana);
      expect(yield* news).toEqual([]);

      date("2026-12-24", "accepted", "11:00", "11:30");
      date("2026-12-25", "accepted");
      expect(yield* news).toEqual([]);

      date("2026-12-25", "accepted", "12:00", "12:30");
      expect(yield* news).toEqual([
        { text: "Changed event, 2026-12-25T12:00 to 2026-12-25T12:30 Asia/Tokyo" },
      ]);
    }),
  ),
);

it.live("shows a repeating event as its service does: skipped, moved and lone dates", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      google.put(ana, {
        id: "standup",
        summary: "Standup",
        location: "Room 1",
        start: at("2026-12-07T09:00"),
        end: at("2026-12-07T09:15"),
        recurrence: [
          "RRULE:FREQ=WEEKLY;UNTIL=20270201T145959Z",
          "EXDATE;TZID=Asia/Tokyo:20261228T090000",
          "EXDATE:20270104T000000Z",
        ],
      });
      google.change(ana, dateId("standup", "2027-01-11T00:00:00Z"), {
        start: at("2027-01-12T14:00"),
        end: at("2027-01-12T14:15"),
      });
      google.remove(ana, dateId("standup", "2027-01-18T00:00:00Z"));
      google.put(ana, {
        id: dateId("someones", "2027-01-20T00:00:00Z"),
        recurringEventId: "someones",
        originalStartTime: at("2027-01-20T09:00"),
        summary: "Their review",
        start: at("2027-01-20T09:00"),
        end: at("2027-01-20T10:00"),
      });
      yield* signInAs(ana);

      const from = { from: "2026-12-20", search: ["standup", "review"] };
      const times = Effect.map(listed(from), (listed) =>
        events(listed).map((line) => line.split(", ").slice(0, 2).join(" ")),
      );
      expect(yield* times).toEqual([
        "Standup Mon 2026-12-21T09:00 to 09:15",
        "Standup Tue 2027-01-12T14:00 to 14:15",
        "Their review Wed 2027-01-20T09:00 to 10:00",
        "Standup Mon 2027-01-25T09:00 to 09:15",
        "Standup Mon 2027-02-01T09:00 to 09:15",
      ]);

      google.change(ana, "standup", { summary: "Daily standup" });
      yield* later;

      expect(yield* times).toHaveLength(5);
    }),
  ),
);

it.live("adds, changes and deletes events at the service, by the same tools", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      const own = yield* add({ title: "Water plants", starts: "2026-12-23T08:00" });
      yield* signInAs(ana);
      yield* listed();

      const added = yield* add({
        title: "Gym",
        starts: "2026-12-24T18:00",
        ends: "2026-12-24T19:30",
        repeats: "FREQ=WEEKLY;COUNT=5",
      });
      const id = idOf(added, "Gym");

      expect(google.event(ana, id.replaceAll("-", ""))).toMatchObject({
        summary: "Gym",
        start: { dateTime: "2026-12-24T18:00:00+09:00", timeZone: "Asia/Tokyo" },
        recurrence: ["RRULE:FREQ=WEEKLY;COUNT=5"],
        transparency: "opaque",
      });
      expect(yield* change({ id, place: "Shibuya", which: "all", on: "2026-12-24" })).toContain(
        "at Shibuya",
      );
      yield* change({ id, on: "2026-12-31", which: "this", starts: "2026-12-30T18:00" });
      yield* drop({ id, on: "2027-01-07", which: "this" });
      yield* change({ id, on: "2027-01-14", which: "following", title: "Swim" });

      const all = events(yield* listed({ search: ["gym", "swim"] })).map((line) =>
        line.split(", ").slice(0, 2).join(" "),
      );
      expect(all).toEqual([
        "Gym Thu 2026-12-24T18:00 to 19:30",
        "Gym Wed 2026-12-30T18:00 to 19:30",
        "Swim Thu 2027-01-14T18:00 to 19:30",
        "Swim Thu 2027-01-21T18:00 to 19:30",
      ]);
      expect(google.live(ana).map(({ summary, recurrence }) => [summary, recurrence])).toEqual(
        expect.arrayContaining([
          ["Swim", ["RRULE:FREQ=WEEKLY;COUNT=2"]],
          ["Gym", ["RRULE:FREQ=WEEKLY;UNTIL=20270113T145959Z"]],
        ]),
      );

      yield* drop({ id, which: "all" });
      expect(google.live(ana).map(({ summary }) => summary)).toEqual(["Dr Tan, cleaning", "Swim"]);

      expect(yield* listed({ search: ["plants"] })).toContain("on Lumkin's own Personal calendar");
      const plants = idOf(own, "Water");
      yield* change({ id: plants, calendar: ana });
      expect(google.live(ana).map(({ summary }) => summary)).toContain("Water plants");
      expect(idOf(yield* listed({ search: ["plants"] }), "Water")).toBe(plants);
      yield* change({ id: plants, calendar: "Personal" });
      expect(google.live(ana).map(({ summary }) => summary)).not.toContain("Water plants");
      expect(yield* listed({ search: ["plants"] })).toContain("on Lumkin's own Personal calendar");
    }),
  ),
);

it.live("keeps an event that leaves a calendar and comes back, however often", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();
      const added = yield* add({
        title: "Choir",
        starts: "2026-12-23T18:00",
        repeats: "FREQ=WEEKLY;COUNT=3",
      });
      const id = idOf(added, "Choir");
      const everyDate = { id, on: "2026-12-23", which: "all" } as const;
      const atGoogle = () => google.live(ana).filter(({ summary }) => summary === "Choir");

      yield* change({ id, on: "2026-12-30", which: "this", place: "Ebisu" });

      for (const _ of [1, 2, 3]) {
        yield* change({ ...everyDate, calendar: "Personal" });
        expect(atGoogle()).toEqual([]);
        yield* change({ ...everyDate, calendar: ana });
        expect(atGoogle().map(({ location }) => location)).toEqual(["", "Ebisu"]);
        yield* later;
        const now = yield* listed({ search: ["choir"] });
        expect(events(now)).toHaveLength(3);
        expect(events(now)[1]).toContain(`at Ebisu, on the ${ana} calendar`);
        expect(idOf(now, "Choir")).toBe(id);
      }
    }),
  ),
);

it.live("keeps the dates that were changed or deleted when the whole series moves", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();
      const added = yield* add({
        title: "Gym",
        starts: "2026-12-24T18:00",
        ends: "2026-12-24T19:00",
        repeats: "FREQ=WEEKLY;COUNT=5",
      });
      const id = idOf(added, "Gym");
      const all = Effect.map(listed({ search: ["gym", "swim"] }), (listed) =>
        events(listed).map((line) => line.split(", ").slice(0, 2).join(" ")),
      );

      yield* change({ id, on: "2026-12-31", which: "this", starts: "2026-12-30T12:00" });
      yield* drop({ id, on: "2027-01-07", which: "this" });
      yield* change({ id, on: "2027-01-14", which: "this", title: "Swim" });
      yield* change({ id, on: "2026-12-24", which: "all", starts: "2026-12-24T17:00" });

      const moved = [
        "Gym Thu 2026-12-24T17:00 to 18:00",
        "Gym Wed 2026-12-30T12:00 to 13:00",
        "Swim Thu 2027-01-14T17:00 to 18:00",
        "Gym Thu 2027-01-21T17:00 to 18:00",
      ];
      expect(yield* all).toEqual(moved);
      google.forgetBookmarks();
      yield* later;
      expect(yield* all).toEqual(moved);

      google.change(ana, id.replaceAll("-", ""), {
        start: at("2026-12-24T09:00"),
        end: at("2026-12-24T10:00"),
      });
      yield* later;
      expect(yield* all).toEqual(
        ["2026-12-24", "2026-12-31", "2027-01-07", "2027-01-14", "2027-01-21"].map(
          (day) => `Gym Thu ${day}T09:00 to 10:00`,
        ),
      );
    }),
  ),
);

it.live("changes the latest version of an event, unless it says something else by now", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const id = idOf(yield* listed(), "Dr Tan");

      google.change(ana, "dentist", { colorId: "5" });
      expect(yield* change({ id, notes: "Bring the card" })).toContain("Bring the card");
      expect(google.event(ana, "dentist")).toMatchObject({
        colorId: "5",
        description: "Bring the card",
      });

      google.change(ana, "dentist", { start: at("2026-12-26T15:00"), end: at("2026-12-26T16:00") });
      expect(yield* why(change({ id, starts: "2026-12-25T17:00" }))).toContain(
        "was changed somewhere else a moment ago, so nothing was changed",
      );
      expect(events(yield* listed())[0]).toContain("Sat 2026-12-26T15:00");

      google.status = 500;
      expect(yield* why(change({ id, title: "Dentist" })).pipe(Effect.race(waiting))).toContain(
        "Google didn't answer",
      );
      google.status = 200;
      expect(google.event(ana, "dentist")).toMatchObject({ summary: "Dr Tan, cleaning" });
      expect(events(yield* listed())[0]).toContain("Dr Tan, cleaning");

      const holiday = idOf(yield* listed(), "New Year");
      expect(yield* why(change({ id: holiday, title: "Mine" }))).toContain("that you can change");
    }),
  ),
);

const waiting = TestClock.adjust("1 seconds").pipe(Effect.andThen(Effect.yieldNow), Effect.forever);

it.live("invites people and adds a call, and asks before emailing guests about a change", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      expect(yield* why(add({ title: "Call", starts: "2026-12-24T15:00", video_call: true }))).toBe(
        "Lumkin's own calendar can't make a video call link, so nothing changed. A calendar from Google can. If the owner has one connected, use that calendar, and if not, offer connect. You can also save the event without that.",
      );
      expect(events(yield* listed())).toEqual([]);
      yield* signInAs(ana);
      yield* listed();

      const added = yield* add({
        title: "Call",
        starts: "2026-12-24T15:00",
        guests: ["cy@example.com"],
        video_call: true,
      });
      const id = idOf(added, "Call");

      expect(added).toContain(
        "with cy@example.com (hasn't answered), video call at https://meet.google.com/abc-defg-hij",
      );
      expect(google.asked.at(-1)).toBe("POST telling all");

      expect(yield* why(change({ id, starts: "2026-12-24T16:00" }))).toBe(
        "Nothing changed yet: cy@example.com would be told. Ask the owner whether to email them about it, then do this again with email_guests.",
      );
      expect(yield* why(drop({ id }))).toContain("Nothing changed yet");
      expect(google.asked).toHaveLength(1);

      yield* change({ id, starts: "2026-12-24T16:00", email_guests: false });
      expect(google.asked.at(-1)).toContain("telling none");
      expect(
        yield* change({
          id,
          add_guests: ["di@example.com"],
          remove_guests: ["CY@example.com"],
          video_call: false,
          email_guests: true,
        }),
      ).toMatch(/with di@example.com \(hasn't answered\)$/);
      expect(google.asked.at(-1)).toContain("telling all");
      yield* drop({ id, email_guests: true });
      expect(google.asked.at(-1)).toContain("telling all");
      expect(google.live(ana)).toHaveLength(1);
    }),
  ),
);

it.live("answers an invitation, and leaves what only the organiser can change", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      google.put(ana, {
        id: "review",
        summary: "Review",
        start: at("2026-12-24T15:00"),
        end: at("2026-12-24T16:00"),
        recurrence: ["RRULE:FREQ=DAILY;COUNT=2"],
        organizer: { email: bo },
        attendees: [
          { email: bo, displayName: "Bo", responseStatus: "accepted" },
          { email: ana, self: true, responseStatus: "needsAction" },
          { email: "room@resource", resource: true, responseStatus: "accepted" },
        ],
      });
      yield* signInAs(ana);
      const before = yield* listed({ search: ["review"] });
      const id = idOf(before, "Review");

      expect(events(before)[0]).toContain(
        "with Bo <bo@example.com> (coming), the owner hasn't answered the invitation",
      );
      const answer = (given: Parameters<typeof answerInvitation.run>[0]) =>
        Effect.map(answerInvitation.run(given, context), said);

      expect(yield* answer({ id, which: "all", answer: "accepted" })).toContain(
        "the owner said yes",
      );
      expect(yield* answer({ id, on: "2026-12-25", which: "this", answer: "declined" })).toContain(
        "the owner said no",
      );
      expect(google.event(ana, "review")).toMatchObject({
        attendees: [
          { email: bo },
          { email: ana, responseStatus: "accepted" },
          { email: "room@resource" },
        ],
      });
      expect(
        events(yield* listed({ search: ["review"] })).map((line) =>
          line.includes("takes up no time"),
        ),
      ).toEqual([false, true]);
      expect(
        yield* why(
          change({ id, title: "Mine now", which: "all", on: "2026-12-24", email_guests: false }),
        ),
      ).toBe(
        "Google didn't allow that, so nothing changed: only whoever organises the event can change that.",
      );
      const dentist = idOf(yield* listed(), "Dr Tan");
      expect(yield* why(answer({ id: dentist, answer: "accepted" }))).toContain(
        "isn't an invitation",
      );
    }),
  ),
);

const group = Effect.gen(function* () {
  const { id, threadId } = yield* threadFor("telegram", "-1", "shared");
  yield* recordReceived({
    externalThreadId: id,
    externalId: "1",
    payload: { chat: { title: "Family" } },
  });

  return threadId;
});

it.live("shows a group only what's shared with it, and never who's invited", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      google.put(ana, {
        id: "party",
        summary: "Party",
        start: at("2026-12-24T19:00"),
        end: at("2026-12-24T23:00"),
        attendees: [{ email: "cy@example.com" }],
      });
      google.put(ana, {
        id: "secret",
        summary: "Surprise",
        visibility: "private",
        start: at("2026-12-26T19:00"),
        end: at("2026-12-26T20:00"),
      });
      yield* signInAs(ana);
      yield* listed();
      const threadId = yield* group;
      const [, groupList, , groupDelete] = groupCalendar;
      const inGroup = Effect.map(groupList.run({}, { threadId, callId: "call" }), said);
      const share = (calendar: string, level: "busy" | "details" | "edit") =>
        shareCalendar.run({ calendar, group: "Family", level }, context);

      expect(yield* inGroup).toContain("Nothing found.");
      yield* share(ana, "details");

      const seen = yield* inGroup;
      expect(seen).toContain("Party, Thu 2026-12-24T19:00 to 23:00\n");
      expect(seen).toContain("The owner has also shared the owner's own calendar.");
      expect(seen).toContain(
        "The owner is busy with an event marked private, Sat 2026-12-26T19:00 to 20:00",
      );
      expect(seen).toContain("Only the owner can change it, from their own chat with you");
      expect(seen).not.toMatch(/cy@example|ana@example|Surprise/);

      yield* share(ana, "edit");
      const party = idOf(yield* inGroup, "Party");
      expect(yield* why(groupDelete.run({ id: party }, { threadId, callId: "call" }))).toBe(
        "That event has guests, so only the owner can change it, from their own chat with you.",
      );
      expect(yield* why(share("Holidays", "edit"))).toContain("can only look at Holidays");
    }),
  ),
);

it.live("shows a group what a private event is once the owner says so, and hides it again", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      google.put(ana, {
        id: "haircut",
        summary: "Haircut",
        visibility: "confidential",
        start: at("2026-12-29T11:30"),
        end: at("2026-12-29T12:30"),
      });
      yield* signInAs(ana);
      const threadId = yield* group;
      const [, groupList, groupUpdate] = groupCalendar;
      const inGroup = Effect.map(groupList.run({}, { threadId, callId: "call" }), said);
      const share = (level: "busy" | "edit") =>
        shareCalendar.run({ calendar: ana, group: "Family", level }, context);

      const own = yield* listed();
      const id = idOf(own, "Haircut");
      expect(own).toMatch(/Haircut, .*, marked private/);
      yield* share("edit");
      expect(yield* inGroup).not.toContain("Haircut");
      expect(
        yield* why(groupUpdate.run({ id, title: "Seen" }, { threadId, callId: "call" })),
      ).toContain("There's no event");

      yield* change({ id, title: "Haircut and colour" });
      expect(google.bodies.at(-1)).toEqual({ summary: "Haircut and colour" });
      expect(yield* change({ id, visibility: "default" })).not.toContain("marked");
      expect(google.bodies.at(-1)).toEqual({ visibility: "default" });
      expect(yield* inGroup).toContain("Haircut and colour, Tue 2026-12-29T11:30 to 12:30");
      expect(yield* inGroup).not.toContain("private");

      yield* share("busy");
      expect(yield* inGroup).toContain("The owner is busy, Tue 2026-12-29");
      expect(yield* change({ id, visibility: "public" })).toContain("marked public");
      expect(yield* inGroup).toContain("Haircut and colour");

      yield* change({ id, visibility: "private" });
      expect(google.event(ana, "haircut")).toMatchObject({ visibility: "private" });
      expect(yield* inGroup).toContain("The owner is busy, Tue 2026-12-29");
      expect(yield* inGroup).not.toMatch(/Haircut|private/);
    }),
  ),
);

it.live("keeps one visibility for a whole series, also when it's split or moved", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      const own = yield* add({
        title: "Diary",
        starts: "2026-12-23T08:00",
        visibility: "private",
      });
      yield* signInAs(ana);
      yield* listed();
      const added = yield* add({
        title: "Therapy",
        starts: "2026-12-23T10:00",
        repeats: "FREQ=WEEKLY;COUNT=4",
        visibility: "private",
      });
      const id = idOf(added, "Therapy");
      const visibilities = () =>
        google
          .live(ana)
          .filter(({ summary }) => summary !== "Dr Tan, cleaning")
          .map(({ summary, visibility }) => [summary, visibility]);

      expect(added).toContain("marked private");
      expect(visibilities()).toEqual([["Therapy", "private"]]);

      yield* change({ id, on: "2026-12-30", which: "this", place: "Ebisu" });
      expect(
        yield* why(change({ id, on: "2026-12-30", which: "this", visibility: "default" })),
      ).toContain("Only following or all can change its calendar, its visibility");
      yield* change({ id, on: "2027-01-06", which: "following", title: "Coaching" });
      expect(visibilities()).toEqual(
        expect.arrayContaining([
          ["Therapy", "private"],
          ["Coaching", "private"],
        ]),
      );

      yield* change({ id, on: "2026-12-23", which: "all", visibility: "default" });
      const dates = events(yield* listed({ search: ["therapy"] }));
      expect(dates).toHaveLength(2);
      expect(dates.join("\n")).not.toContain("marked");

      yield* change({ id: idOf(own, "Diary"), calendar: ana });
      expect(visibilities()).toContainEqual(["Diary", "private"]);
    }),
  ),
);

it.live("says how old its copy is when the service can't be reached, or ends the sign-in", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();
      google.status = 401;
      yield* later;

      const out = yield* listed();
      expect(events(out)).toHaveLength(2);
      expect(out).toContain(
        `The calendars of ${ana} couldn't be checked just now, so this is how it was at 2026-12-22T16:00. Google no longer lets you in, and the owner can sign in again with settings__connect.`,
      );
    }),
  ),
);

it.live("copies no calendars and changes no events unless their owner allowed it", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana, /calendar/);
      google.status = 500;

      expect(yield* listed()).toContain(
        `The calendars of ${ana} aren't here. The owner hasn't let you read calendars there. ${howToAllow}`,
      );

      google.status = 200;
      yield* signInAs(ana, /calendar\.events$/);
      const id = idOf(yield* listed(), "Dr Tan");

      expect(id).not.toBe("");
      expect(yield* why(change({ id, title: "Dentist" }))).toBe(
        `The owner hasn't let you change events in ${ana}, so nothing changed. ${howToAllow}`,
      );
      expect(yield* listed()).toContain("Dr Tan, cleaning");
    }),
  ),
);

const waitingForAnswers = TestClock.adjust("300 millis").pipe(
  Effect.andThen(TestClock.withLive(Effect.sleep("20 millis"))),
  Effect.forever,
);

it.live("keeps people's addresses and events out of what it records, but says what failed", () =>
  Effect.gen(function* () {
    const received = yield* collect;

    yield* HttpServer.addressFormattedWith((endpoint) =>
      withCalendars((google) =>
        Effect.gen(function* () {
          yield* signInAs(ana);
          const id = idOf(yield* listed({ search: ["cleaning"] }), "Dr Tan");

          yield* change({ id, notes: "Bring the card" });
          google.change(ana, "dentist", { colorId: "5" });
          yield* change({ id, starts: "2026-12-25T17:00" });
          google.status = 401;
          yield* later;
          yield* listed();
          yield* why(change({ id, title: "Dentist" }));
          google.close();
          yield* why(change({ id, title: "Dentist" })).pipe(Effect.race(waitingForAnswers));
        }),
      ).pipe(Effect.provide(AsJson.pipe(Layer.provide(sendingTo(endpoint))))),
    );

    const all = yield* Ref.get(received);
    const spans = yield* spansIn(all);
    const requests = spans.filter(({ name }) => name === "google.request");
    const statuses = requests.map(({ attributes }) =>
      valueOf(attributes, "http.response.status_code"),
    );

    expect(statuses).toEqual(expect.arrayContaining(["200", "412", "401"]));
    expect(requests.map(({ attributes }) => valueOf(attributes, "error.type"))).toContain(
      "TransportError",
    );
    expect((yield* logsIn(all)).map(({ body }) => body?.stringValue)).toContain(
      "Couldn't check a Google calendar: CalendarServiceSignedOut",
    );
    const everything = everythingIn(all);

    for (const own of [ana, encodeURIComponent(ana), "Dr Tan", "Ebisu", "cleaning", "the card"]) {
      expect(everything).not.toContain(own);
    }
  }).pipe(Effect.scoped, Effect.provide(Collector)),
);

it.live("puts new events on the first account's main calendar, or where the owner says", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      google.has(bo, [
        { id: bo, summary: "Work", accessRole: "owner", primary: true },
        { id: ana, summary: ana, accessRole: "writer" },
      ]);
      const calendars = Effect.map(listCalendars.run({}, context), said);
      const newOnes = Effect.map(calendars, (lines) =>
        lines.split("\n").filter((line) => line.includes("where the owner's new events go")),
      );

      yield* signInAs(ana);
      expect(yield* newOnes).toEqual([expect.stringContaining(`${ana}, from Google as ${ana}`)]);
      yield* signInAs(bo);
      expect(yield* newOnes).toEqual([expect.stringContaining(`${ana}, from Google as ${ana}`)]);
      expect(yield* calendars).toContain(`Holidays, from Google as ${ana}, only to look at`);
      expect(events(yield* listed({ search: ["Tan"] }))).toHaveLength(1);

      expect(yield* calendars).toMatch(/: Personal, Lumkin's own, no group sees it/);
      expect(
        (yield* everyDate(main, "Asia/Tokyo")).find(({ title }) => title.startsWith("Dr Tan")),
      ).toMatchObject({ calendar: ana, service: "Google" });

      expect(said(yield* setMainCalendar.run({ calendar: "work" }, context))).toBe(
        "New events go on the Work calendar from Google now.",
      );
      expect(yield* newOnes).toEqual([expect.stringContaining(`Work, from Google as ${bo}`)]);
      expect(yield* why(setMainCalendar.run({ calendar: "Holidays" }, context))).toContain(
        "can only look at Holidays",
      );

      const { forget } = yield* CalendarSync;
      const sql = yield* SqlClient.SqlClient;
      const tan = idOf(yield* listed(), "Dr Tan");
      yield* says(main, yield* ownerId());
      yield* createEventReminder.run({ minutes: 10, event: tan }, context);
      yield* createEventReminder.run({ minutes: 30 }, context);
      const scheduled = Effect.map(listScheduled.run({}, context), said);
      expect(yield* scheduled).toContain("Dr Tan");
      yield* forget({ service: "google", account: bo });
      expect(yield* sql`select id from calendars where account = ${bo}`).toEqual([]);
      expect(yield* sql`select account from calendars where main = 1`).toEqual([{ account: ana }]);
      yield* forget({ service: "google", account: ana });
      expect(yield* sql`select name, main from calendars`).toEqual([{ name: "Personal", main: 1 }]);
      expect(yield* sql`select id from calendar_events`).toEqual([]);
      expect(
        yield* sql`
          select trigger ->> '$.minutes' as minutes from automations where deleted_at is null
        `,
      ).toEqual([{ minutes: 30 }]);
    }),
  ),
);

it.live("asks to be told of changes where it has a real address, and renews that in time", () =>
  withCalendars(
    (google) =>
      Effect.gen(function* () {
        google.expires = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-29T07:00:00Z"));
        yield* signInAs(ana);
        yield* listed();

        const [channel] = google.channels;
        expect(google.channels).toHaveLength(1);
        expect(channel).toMatchObject({
          calendar: ana,
          address: "https://lumkin.example.com/api/webhooks/google/calendar",
        });
        const { noticed, release } = yield* CalendarSync;
        const sql = yield* SqlClient.SqlClient;
        const titles = sql`select title from calendar_events order by title`;

        expect(JSON.stringify(yield* sql`select * from calendar_webhooks`)).not.toContain(
          channel?.token,
        );
        google.put(ana, {
          id: "lunch",
          summary: "Lunch",
          start: at("2026-12-24T12:00"),
          end: at("2026-12-24T13:00"),
        });
        expect(yield* noticed(channel?.id ?? "", "made up")).toBe(false);
        expect(yield* noticed("made up", channel?.token ?? "")).toBe(false);
        expect(yield* noticed(channel?.id ?? "", channel?.token ?? "")).toBe(true);
        yield* titles.pipe(
          Effect.filterOrFail((all) => all.length === 3),
          eventually,
          TestClock.withLive,
        );

        google.expires = DateTime.toEpochMillis(DateTime.makeUnsafe("2027-01-05T07:00:00Z"));
        yield* TestClock.setTime(
          DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-28T08:00:00Z")),
        );
        yield* listed();
        expect(google.channels).toHaveLength(2);
        expect(google.stopped).toEqual([channel?.id]);

        yield* release({ service: "google", account: ana });
        expect(google.stopped).toEqual(google.channels.map(({ id }) => id));
      }),
    "https://lumkin.example.com",
  ),
);

it.live("checks every few minutes again once nobody tells it of changes any more", () =>
  withCalendars(
    (google) =>
      Effect.gen(function* () {
        google.expires = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-22T06:00:00Z"));
        yield* signInAs(ana);
        yield* listed();
        const sql = yield* SqlClient.SqlClient;
        const titles = sql`select title from calendar_events order by title`;
        const found = (count: number) =>
          titles.pipe(
            Effect.filterOrFail((all) => all.length === count),
            eventually,
            TestClock.withLive,
          );

        yield* found(2);
        for (const [n, title] of ["Lunch", "Dinner"].entries()) {
          google.put(ana, {
            id: title.toLowerCase(),
            summary: title,
            start: at("2026-12-24T12:00"),
            end: at("2026-12-24T13:00"),
          });
          yield* TestClock.withLive(Effect.sleep(Duration.millis(200)));
          yield* TestClock.adjust(Duration.minutes(5));
          yield* found(3 + n);
        }
      }),
    "https://lumkin.example.com",
  ),
);
