import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";

import { lumkinWith } from "./local-workspaces.ts";
import { hashOf } from "#login/links.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import { type GoogleCalendarApi, startGoogleCalendar } from "./connections/google-calendar-api.ts";
import { startEmulator } from "./emulator.ts";
import { eventually, type Home, inDatabase, type Person, twoPeople, using } from "./home.ts";

const day = (date: string) => ({ start: { date }, end: { date } });

const notify = (home: Home, channel: string, token: string) =>
  Effect.promise(async () => {
    const response = await fetch(`${home.url}/api/webhooks/google/calendar`, {
      method: "POST",
      headers: {
        "x-goog-channel-id": channel,
        "x-goog-channel-token": token,
        "x-goog-resource-state": "exists",
      },
    });

    return response.status;
  });

const titles = (person: Person) =>
  inDatabase(person, (database) =>
    database
      .prepare("select title from calendar_events order by title")
      .all()
      .map(({ title }) => title),
  );

const titlesBecome = (person: Person, expected: ReadonlyArray<string>) =>
  titles(person).pipe(
    Effect.filterOrFail((found) => found.join() === expected.join()),
    eventually,
  );

const watching = Effect.fnUntraced(function* (person: Person) {
  const channel = randomUUID();
  const token = `${person.id}.${person.word}`;

  yield* inDatabase(person, (database) =>
    database
      .prepare(
        `insert into calendar_webhooks
          select ?, id, ?, 'resource', ?, 4102444800000, 0 from calendars where provider = 'google'`,
      )
      .run(randomUUID(), channel, hashOf(token)),
  );

  return { channel, token };
});

it.live("takes Google's word that a calendar changed, for whoever it's about", () => {
  let calendars: GoogleCalendarApi | undefined;

  return twoPeople(
    ([ana, ben], home) =>
      Effect.gen(function* () {
        const google = yield* Effect.fromNullishOr(calendars);
        const open = Effect.fnUntraced(function* (person: Person, email: string) {
          google.has(email, [{ id: email, summary: email, accessRole: "owner", primary: true }]);
          google.put(email, { id: "first", summary: person.word, ...day("2099-01-01") });
          const page = yield* using(home, person);

          if (person === ana) {
            yield* page.ask("/connections/google/client", client);
          }
          const { location } = yield* page.ask("/connections/google/start");
          const sentBack = yield* consent(location ?? "", email);
          yield* page.ask(`/connections/google/finish?${sentBack.toString()}`);
          yield* titlesBecome(person, [person.word]);

          return page;
        });
        const hers = yield* open(ana, "ana@example.com");
        yield* open(ben, "bo@example.com");
        const about = yield* watching(ana);
        const other = yield* watching(ben);

        for (const email of ["ana@example.com", "bo@example.com"]) {
          google.put(email, { id: "second", summary: "A walk", ...day("2099-01-02") });
        }
        const folders = readdirSync(home.root, { recursive: true }).length;

        expect(yield* notify(home, about.channel, other.token)).toBe(404);
        expect(yield* notify(home, about.channel, `${ana.id}.guess`)).toBe(404);
        expect(yield* notify(home, about.channel, `${randomUUID()}.${ana.word}`)).toBe(404);
        expect(yield* notify(home, about.channel, "../../etc")).toBe(404);
        expect(readdirSync(home.root, { recursive: true })).toHaveLength(folders);

        expect(yield* notify(home, about.channel, about.token)).toBe(204);
        yield* titlesBecome(ana, ["A walk", ana.word].toSorted());
        expect(yield* titles(ben)).toEqual([ben.word]);

        const model = yield* startEmulator([
          {
            id: "disconnect",
            match: { textContains: "Disconnect it", hasToolResult: false },
            reply: [
              { type: "tool_call", name: "settings__disconnect", arguments: { service: "google" } },
            ],
          },
          { id: "done", reply: [{ type: "text", text: "Done." }] },
        ]);
        yield* hers.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
        yield* hers.send("Disconnect it.");
        yield* hers.settled(1);
        const { asks } = yield* hers.events;
        const accept = `/threads/main/asks/${asks[0].toolCallId}/disconnect`;

        expect((yield* hers.ask(accept, {})).status).toBe(204);
        expect(yield* titles(ana)).toEqual([]);
        expect(google.stopped).toEqual([about.channel]);
        expect(yield* notify(home, about.channel, about.token)).toBe(404);
        expect(yield* titles(ben)).toEqual([ben.word]);
      }),
    ({ url }) =>
      lumkinWith({
        google: Effect.gen(function* () {
          const api = yield* startGoogleApi(`${url}/connections/google/finish`);
          calendars = yield* startGoogleCalendar(api.url);

          return googleSetupAt(api.url, "http://127.0.0.1:9/mcp", calendars.url);
        }).pipe(Layer.unwrap),
      }),
  );
});
