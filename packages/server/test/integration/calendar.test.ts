import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { guessTimeZone } from "#settings.ts";
import { changeEvent, createEvent, deleteEvent, listEvents } from "#tools/calendar.ts";
import { inProcess } from "#thread/wakeup.ts";
import { toListeners } from "#updates.ts";
import { NewDatabase } from "./new-database.ts";

const start = Effect.gen(function* () {
  yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-22T07:00:00Z")));
  yield* guessTimeZone("Asia/Tokyo");
});

const said = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("");

const context = { threadId: 1, callId: "call" };
const add = (given: Parameters<typeof createEvent.run>[0]) =>
  Effect.map(createEvent.run(given, context), said);
const list = (given: Parameters<typeof listEvents.run>[0] = {}) =>
  Effect.map(listEvents.run(given, context), said);
const change = (given: Parameters<typeof changeEvent.run>[0]) =>
  Effect.map(changeEvent.run(given, context), said);
const remove = (id: number) => Effect.map(deleteEvent.run({ id }, context), said);

const titles = (listed: string) =>
  listed
    .split("\n")
    .slice(1)
    .map((line) => line.replace(/^\d+: /, "").split(",")[0]);

const why = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.flip(effect), (error) =>
    error instanceof Error ? error.message : String(error),
  );

const moveTo = (zone: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql`update settings set value = ${JSON.stringify(zone)} where key = 'locale.time_zone'`,
  );

const Services = Layer.mergeAll(NewDatabase, toListeners, inProcess, TestClock.layer());

it.live("adds an event, then lists, changes and deletes it", () =>
  Effect.gen(function* () {
    yield* start;

    expect(yield* list()).toBe("Nothing found.");
    expect(yield* add({ title: "Dentist", starts: "2026-12-25T15:00" })).toBe(
      "Added 1: Dentist, Fri 2026-12-25T15:00 to 16:00",
    );
    expect(
      yield* change({ id: 1, starts: "2026-12-26T09:30", place: "Ebisu", notes: "Bring the card" }),
    ).toBe("Now 1: Dentist, Sat 2026-12-26T09:30 to 10:30, at Ebisu. Notes: Bring the card");
    expect(yield* list()).toBe(
      "Times are in Asia/Tokyo.\n1: Dentist, Sat 2026-12-26T09:30 to 10:30, at Ebisu. Notes: Bring the card",
    );
    expect(yield* change({ id: 1, ends: "2026-12-26T10:00", place: "", notes: "" })).toBe(
      "Now 1: Dentist, Sat 2026-12-26T09:30 to 10:00",
    );

    expect(yield* remove(1)).toBe("Deleted Dentist.");
    expect(yield* list()).toBe("Nothing found.");
    expect(yield* why(remove(1))).toBe("There's no event 1. Check with list_events.");
    expect(yield* why(change({ id: 1, title: "Back" }))).toContain("There's no event 1.");
  }).pipe(Effect.provide(Services)),
);

it.live("keeps all-day events to their days, and turns them into timed ones and back", () =>
  Effect.gen(function* () {
    yield* start;

    expect(yield* add({ title: "Holiday", starts: "2026-12-25" })).toContain(
      "all day Fri 2026-12-25",
    );
    expect(yield* change({ id: 1, ends: "2026-12-27" })).toContain(
      "all day from Fri 2026-12-25 to Sun 2026-12-27",
    );
    expect(yield* change({ id: 1, starts: "2026-12-30" })).toContain(
      "all day from Wed 2026-12-30 to Fri 2027-01-01",
    );
    yield* moveTo("America/New_York");
    expect(yield* list()).toContain("all day from Wed 2026-12-30 to Fri 2027-01-01");
    expect(yield* list({ from: "2027-01-02" })).toBe("Nothing found.");
    expect(titles(yield* list({ from: "2027-01-01", to: "2027-01-01" }))).toEqual(["Holiday"]);

    expect(yield* change({ id: 1, starts: "2026-12-30T09:00" })).toContain(
      "Wed 2026-12-30T09:00 to 10:00",
    );
    expect(yield* change({ id: 1, starts: "2026-12-30" })).toContain("all day Wed 2026-12-30");
  }).pipe(Effect.provide(Services)),
);

it.live(
  "holds an event to its moment when the owner travels, and hears new times where they are",
  () =>
    Effect.gen(function* () {
      yield* start;
      yield* add({ title: "Call", starts: "2026-12-25T08:00", ends: "2026-12-25T09:00" });

      yield* moveTo("America/New_York");
      expect(yield* list()).toBe(
        "Times are in America/New_York.\n1: Call, Thu 2026-12-24T18:00 to 19:00",
      );
      expect(titles(yield* list({ from: "2026-12-24", to: "2026-12-24" }))).toEqual(["Call"]);
      expect(yield* list({ from: "2026-12-25", to: "2026-12-25" })).toBe("Nothing found.");
      expect(yield* change({ id: 1, ends: "2026-12-24T18:30" })).toContain(
        "Thu 2026-12-24T18:00 to 18:30",
      );
      expect(yield* change({ id: 1, starts: "2026-12-24T23:45" })).toContain(
        "Thu 2026-12-24T23:45 to Fri 2026-12-25T00:15",
      );
    }).pipe(Effect.provide(Services)),
);

it.live("lists from today unless told otherwise, soonest first, by any words", () =>
  Effect.gen(function* () {
    yield* start;
    yield* add({ title: "Later", starts: "2027-03-01T10:00", place: "Clinic" });
    yield* add({ title: "Yesterday", starts: "2026-12-21T10:00", notes: "Clinic, floor 2" });
    yield* add({ title: "This morning", starts: "2026-12-22T08:00" });
    yield* add({ title: "Overnight", starts: "2026-12-21T23:00", ends: "2026-12-22T01:00" });
    yield* add({ title: "Midnight", starts: "2026-12-23T00:00", ends: "2026-12-23T00:00" });

    expect(titles(yield* list())).toEqual(["Overnight", "This morning", "Midnight", "Later"]);
    expect(titles(yield* list({ to: "2026-12-22" }))).toEqual(["Overnight", "This morning"]);
    expect(titles(yield* list({ from: "2026-12-23", to: "2026-12-23" }))).toEqual(["Midnight"]);
    expect(titles(yield* list({ from: "2026-01-01", search: "clinic" }))).toEqual([
      "Yesterday",
      "Later",
    ]);
    expect(titles(yield* list({ from: "2026-01-01", search: "floor CLINIC" }))).toEqual([
      "Yesterday",
    ]);

    yield* Effect.forEach(Array.from({ length: 50 }), () =>
      add({ title: "Busy", starts: "2026-12-24" }),
    );
    expect(yield* list()).toMatch(/There are more than these 50\.$/);
  }).pipe(Effect.provide(Services)),
);

it.live("turns down times that make no sense, and asks where the owner is", () =>
  Effect.gen(function* () {
    const refused = (starts: string, ends?: string) =>
      why(add({ title: "Dentist", starts, ...(ends === undefined ? {} : { ends }) }));

    expect(yield* refused("2026-12-25T15:00")).toContain("Ask them where they're based");
    yield* start;
    for (const time of ["Friday", "2026-02-30", "2026-02-30T10:00", "2026-12-25T15:00:00Z"]) {
      expect(yield* refused(time)).toContain(`${time} isn't a time in Asia/Tokyo`);
    }
    expect(yield* refused("2026-12-25T15:00", "2026-12-25T14:00")).toBe(
      "It ends before it starts.",
    );
    expect(yield* refused("2026-12-25T15:00", "2026-12-26")).toContain("Give both");
    expect(yield* why(list({ from: "Friday" }))).toContain("Friday isn't a day");
    yield* moveTo("America/New_York");
    expect(yield* refused("2027-03-14T02:30")).toContain("isn't a time in America/New_York");
    expect(yield* list({ from: "2026-01-01" })).toBe("Nothing found.");
  }).pipe(Effect.provide(Services)),
);
