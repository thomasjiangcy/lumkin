import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { EmailServices } from "#email/services.ts";
import { approve, heldIn } from "#held/actions.ts";
import { carryOutDue } from "#held/carry-out.ts";
import { settledResult } from "#held/told.ts";
import { addGuests, composeInvitation } from "#tools/calendar.ts";
import { main } from "./new-database.ts";
import {
  ana,
  at,
  bo,
  events,
  idOf,
  listed,
  signInAs,
  why,
  withCalendars,
} from "./with-calendars.ts";

const cy = { name: "Cy", email: "cy@example.com" };
const di = { name: "", email: "di@example.com" };

const heldBy = <E, R>(callId: string, ran: Effect.Effect<{ readonly held: string }, E, R>) =>
  Effect.gen(function* () {
    const { held: id } = yield* ran;
    const held = (yield* heldIn(main, [callId])).find((held) => held.id === id);

    return held === undefined ? yield* Effect.die("Nothing was held") : held;
  });

const compose = (callId: string, given: Parameters<typeof composeInvitation.run>[0]) =>
  heldBy(callId, composeInvitation.run(given, { threadId: main, callId }));
const inviteTo = (callId: string, given: Parameters<typeof addGuests.run>[0]) =>
  heldBy(callId, addGuests.run(given, { threadId: main, callId }));

const sent = Effect.fnUntraced(function* (id: string, callId: string) {
  const sql = yield* SqlClient.SqlClient;

  expect(yield* approve(id)).toBe(true);
  yield* sql`update held_actions set goes_at = 0 where state = 'going'`;
  yield* carryOutDue();

  return (yield* heldIn(main, [callId])).find((held) => held.id === id);
}, Effect.provide(EmailServices.layerFrom<never>()));

const dinner = {
  title: "Dinner",
  starts: "2027-01-09T19:00",
  ends: "2027-01-09T22:00",
  place: "Our place",
  notes: "Bring nothing.",
  guests: [cy, di] as const,
};

it.live("shows an invitation without adding or sending anything, then sends what it showed", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();
      const before = google.live(ana).length;
      const held = yield* compose("call", dinner);

      expect(held).toMatchObject({
        state: "waiting",
        action: {
          kind: "invitation",
          account: ana,
          event: null,
          title: "Dinner",
          starts: "2027-01-09T19:00",
          ends: "2027-01-09T22:00",
          timeZone: "Asia/Tokyo",
          abroad: false,
          repeats: null,
          nextDates: [],
          place: "Our place",
          notes: "Bring nothing.",
          guests: [cy, di],
          alsoTold: [],
          videoCall: false,
        },
      });
      expect(google.asked).toEqual([]);
      expect(google.live(ana)).toHaveLength(before);
      expect(yield* listed()).not.toContain("Dinner");

      expect(yield* sent(held.id, "call")).toMatchObject({ state: "done" });
      expect(google.asked).toEqual(["POST telling all"]);
      expect(google.bodies.at(-1)).toMatchObject({
        summary: "Dinner",
        location: "Our place",
        attendees: [{ email: cy.email }, { email: di.email }],
      });
      expect(events(yield* listed({ search: ["dinner"] }))[0]).toContain(
        "Dinner, Sat 2027-01-09T19:00 to 22:00, at Our place",
      );
    }),
  ),
);

it.live("sends a repeating or all-day invitation on the dates it showed", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();
      const weekly = yield* compose("weekly", {
        title: "Swimming",
        starts: "2026-12-01T10:00",
        repeats: "FREQ=WEEKLY;COUNT=10",
        guests: [cy, { email: "CY@example.com" }],
        video_call: true,
      });

      expect(weekly.action).toMatchObject({
        starts: "2026-12-01T10:00",
        nextDates: ["2026-12-08T10:00", "2026-12-15T10:00"],
        lastDate: "2027-02-02T10:00",
        goesOn: false,
        guests: [cy],
        videoCall: true,
      });
      yield* sent(weekly.id, "weekly");
      expect(google.bodies.at(-1)).toMatchObject({
        start: { dateTime: "2026-12-01T10:00:00", timeZone: "Asia/Tokyo" },
        recurrence: ["RRULE:FREQ=WEEKLY;COUNT=10"],
      });

      const trip = yield* compose("trip", {
        title: "Trip",
        starts: "2027-02-05",
        ends: "2027-02-07",
        repeats: "FREQ=YEARLY",
        guests: [cy],
      });

      expect(trip.action).toMatchObject({
        starts: "2027-02-05",
        ends: "2027-02-08",
        timeZone: null,
        nextDates: ["2028-02-05", "2029-02-05"],
        lastDate: null,
        goesOn: true,
      });
      yield* sent(trip.id, "trip");
      expect(google.bodies.at(-1)).toMatchObject({
        start: { date: "2027-02-05" },
        end: { date: "2027-02-08" },
      });
    }),
  ),
);

it.live("invites more people to an event, and says who else hears about it", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      google.put(ana, {
        id: "run",
        summary: "Run",
        start: at("2026-12-20T08:00"),
        end: at("2026-12-20T09:00"),
        recurrence: ["RRULE:FREQ=DAILY;COUNT=30"],
        attendees: [{ email: bo, displayName: "Bo", responseStatus: "accepted" }],
      });
      yield* signInAs(ana);
      const id = idOf(yield* listed({ search: ["run"] }), "Run");

      expect(
        yield* why(
          inviteTo("again", { id, on: "2026-12-23T08:00", which: "all", guests: [{ email: bo }] }),
        ),
      ).toBe("They're all invited already.");
      const all = yield* inviteTo("all", {
        id,
        on: "2026-12-23T08:00",
        which: "all",
        guests: [cy, { email: bo }],
      });

      expect(all.action).toMatchObject({
        title: "Run",
        starts: "2026-12-23T08:00",
        guests: [cy],
        alsoTold: [{ name: "Bo", email: bo }],
      });
      expect(google.asked).toEqual([]);
      expect(yield* sent(all.id, "all")).toMatchObject({ state: "done" });
      expect(google.asked.at(-1)).toBe("PATCH run telling all");
      expect(google.event(ana, "run")?.attendees?.map(({ email }) => email)).toEqual([
        bo,
        cy.email,
      ]);

      const one = yield* inviteTo("one", {
        id,
        which: "this",
        on: "2026-12-26T08:00",
        guests: [di],
      });

      expect(one.action).toMatchObject({
        starts: "2026-12-26T08:00",
        nextDates: [],
        guests: [di],
      });
      expect(yield* sent(one.id, "one")).toMatchObject({ state: "done" });
      expect(google.asked.at(-1)).toMatch(/^PATCH run_20261225T230000Z telling all$/);
      expect(google.event(ana, "run")?.attendees).toHaveLength(2);
    }),
  ),
);

it.live("invites nobody when the event isn't what the card showed any more", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      const id = idOf(yield* listed(), "Dr Tan");
      const held = yield* inviteTo("call", { id, guests: [cy] });

      google.change(ana, "dentist", { start: at("2026-12-28T10:00"), end: at("2026-12-28T11:00") });
      yield* TestClock.adjust("2 minutes");
      yield* listed();

      expect(yield* sent(held.id, "call")).toMatchObject({
        state: "failed",
        problem:
          "The event has changed since the owner saw this card, so nobody was invited. Show them a new one.",
      });
      expect(google.asked).toEqual([]);
    }),
  ),
);

it.live("says it may have gone out when the calendar didn't answer", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();
      const held = yield* compose("call", dinner);

      google.status = 503;
      const after = yield* sent(held.id, "call");

      expect(after).toMatchObject({ state: "unsure" });
      expect(after === undefined ? "" : settledResult(after)).toContain("Look on their calendar");
    }).pipe(
      Effect.raceFirst(
        Effect.forever(TestClock.adjust("1 seconds").pipe(Effect.andThen(Effect.yieldNow))),
      ),
    ),
  ),
);

it.live("doesn't show a card that could never be sent", () =>
  withCalendars((google) =>
    Effect.gen(function* () {
      expect(yield* why(compose("own", dinner))).toContain("Lumkin's own calendar can't");
      yield* signInAs(bo, /calendar\.events$/);
      google.has(bo, [{ id: bo, summary: bo, accessRole: "owner", primary: true }]);
      yield* listed();
      expect(yield* why(compose("refused", dinner))).toContain("hasn't let you change");
      expect(yield* why(compose("times", { ...dinner, ends: "2027-01-09T18:00" }))).not.toBe("");
      expect(yield* heldIn(main, ["own", "refused", "times"])).toEqual([]);
      expect(google.asked).toEqual([]);
    }),
  ),
);

it.live("names the time zone when it isn't the owner's", () =>
  withCalendars(() =>
    Effect.gen(function* () {
      yield* signInAs(ana);
      yield* listed();

      expect(
        (yield* compose("call", { ...dinner, time_zone: "Asia/Singapore" })).action,
      ).toMatchObject({ timeZone: "Asia/Singapore", abroad: true, starts: "2027-01-09T19:00" });
    }),
  ),
);
