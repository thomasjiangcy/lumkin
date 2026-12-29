import { ConfigProvider, DateTime, Effect, Layer, Redacted } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { TestClock } from "effect/testing";

import type { Content } from "@lumkin/api/content.ts";
import { CalendarServices } from "#calendar/services.ts";
import { CalendarSync } from "#calendar/sync.ts";
import { Google } from "#connections/google.ts";
import { GoogleSetup } from "#connections/google-setup.ts";
import { googleCalendars } from "#google/calendars.ts";
import { guessTimeZone } from "#settings.ts";
import { inProcess } from "#thread/wakeup.ts";
import { ownCalendar } from "#tools/calendar.ts";
import { toListeners } from "#updates.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import { type GoogleCalendarApi, startGoogleCalendar } from "./connections/google-calendar-api.ts";
import { main, NewDatabase } from "./new-database.ts";

export const returnAddress = "http://localhost/connections/google/finish";
export const ana = "ana@example.com";
export const bo = "bo@example.com";

export const said = (content: typeof Content.Type) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("");

export const context = { threadId: main, callId: "call" };
const [create, list, update, remove] = ownCalendar;

export const add = (given: Parameters<typeof create.run>[0]) =>
  Effect.map(create.run(given, context), said);
export const listed = (given: Parameters<typeof list.run>[0] = {}) =>
  Effect.map(list.run(given, context), said);
export const change = (given: Parameters<typeof update.run>[0]) =>
  Effect.map(update.run(given, context), said);
export const drop = (given: Parameters<typeof remove.run>[0]) =>
  Effect.map(remove.run(given, context), said);
export const why = <A, R>(effect: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.flip(effect), (error) => (error instanceof Error ? error.message : ""));

export const events = (listed: string) =>
  listed
    .split("\n")
    .filter((line) => /^[0-9a-f-]{36}/.test(line))
    .map((line) => line.replace(/^[0-9a-f-]{36}( on [^:]+(:\d\d)?)?: /, ""));
export const idOf = (listed: string, title: string) => {
  const line = listed.split("\n").find((line) => line.includes(title)) ?? "";

  return /[0-9a-f-]{36}/.exec(line)?.[0] ?? "";
};

export const signInAs = (email: string, refused?: RegExp) =>
  Effect.gen(function* () {
    const { signIn, finish } = yield* Google;

    return yield* finish(
      yield* consent((yield* signIn(returnAddress)).url, email, refused && { refused }),
    );
  });

export const at = (time: string) => ({ dateTime: `${time}:00`, timeZone: "Asia/Tokyo" });

export const withCalendars = <A, E, R>(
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
