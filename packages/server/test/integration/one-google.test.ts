import { expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";

import { lumkinWith } from "./local-workspaces.ts";
import { Told } from "#prompt/told.ts";
import { client, consent, googleSetupAt, startGoogleApi } from "./connections/google-api.ts";
import { startEmulator } from "./emulator.ts";
import { type Home, inDatabase, type Person, savedBy, twoPeople, using } from "./home.ts";
import { offersIn } from "./offers-in.ts";

const calling = (id: string, words: string, name: string, input: Record<string, unknown>) => ({
  id,
  match: { textContains: words, hasToolResult: false },
  reply: [{ type: "tool_call", name, arguments: input }],
});

const rules = [
  { id: "answered", match: { textContains: "<answer" }, reply: [{ type: "text", text: "Ok." }] },
  calling("connect", "Connect Google", "settings__connect", {
    service: "google",
    message: "Connect Google?",
  }),
  calling("mine", "Whose email", "codemode", { code: "return await email.search({})" }),
  calling("hers", "Disconnect Ana", "settings__disconnect", {
    service: "google",
    account: "ana@example.com",
  }),
  calling("his", "Disconnect Bo", "settings__disconnect", {
    service: "google",
    account: "bo@example.com",
  }),
  { id: "done", reply: [{ type: "text", text: "Done." }] },
];

const google = ({ url }: Home) =>
  Effect.gen(function* () {
    const api = yield* startGoogleApi(`${url}/connections/google/finish`);

    return googleSetupAt(api.url);
  }).pipe(Layer.unwrap);

const decodeTold = Schema.decodeUnknownSync(Schema.fromJsonString(Told));

const open = Effect.fnUntraced(function* (home: Home, person: Person) {
  const model = yield* startEmulator(rules);
  const page = yield* using(home, person);
  let turns = 0;

  yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });

  return {
    ...page,
    says: Effect.fnUntraced(function* (text: string) {
      turns += 1;
      yield* page.send(text);
      yield* page.settled(turns);

      const { asks } = yield* page.events;
      const [last] = yield* inDatabase(person, (database) =>
        database.prepare("select result from tool_call order by rowid desc limit 1").all(),
      );

      return { asks, said: String(last?.["result"]) };
    }),
    offered: inDatabase(person, (database) =>
      database
        .prepare("select data from events where type = 'instructions' order by seq")
        .all()
        .map(({ data }) => decodeTold(data)),
    ).pipe(Effect.map(offersIn)),
    status: Effect.map(page.ask("/connections/google"), ({ text }) => JSON.parse(text)),
    signIn: Effect.fnUntraced(function* (email: string, allowing?: Parameters<typeof consent>[2]) {
      const { location } = yield* page.ask("/connections/google/start");
      const sentBack = yield* consent(location ?? "", email, allowing);

      return yield* page.ask(`/connections/google/finish?${sentBack.toString()}`);
    }),
    answered: () => {
      turns += 1;
      return page.settled(turns);
    },
  };
});

it.live("signs everyone in with one setup, and keeps each person's accounts to themselves", () =>
  twoPeople(
    ([ana, ben], home) =>
      Effect.gen(function* () {
        const hers = yield* open(home, ana);
        const his = yield* open(home, ben);
        const setup = "/connections/google/client";

        expect((yield* his.ask(setup, client)).status).toBe(403);
        const early = yield* his.says("Connect Google");
        expect(early.asks).toEqual([]);
        expect(early.said).toContain("Only the person who runs this Lumkin can set it up");
        expect(yield* his.offered).toEqual({ schedule: [], nook: [] });

        expect((yield* hers.ask(setup, client)).status).toBe(204);
        expect(yield* his.status).toEqual({ clientSaved: true, canSetUp: false, accounts: [] });
        expect((yield* his.ask(setup, client)).status).toBe(403);

        expect((yield* his.says("Connect Google")).asks).toMatchObject([{ kind: "google" }]);
        expect(yield* his.offered).toHaveProperty("email");
        expect(yield* his.offered).toHaveProperty("calendar");
        expect((yield* his.signIn("bo@example.com")).status).toBe(200);
        yield* his.answered();
        expect(yield* his.status).toMatchObject({ accounts: ["bo@example.com"] });
        expect(yield* hers.status).toEqual({ clientSaved: true, canSetUp: true, accounts: [] });

        expect((yield* hers.signIn("ana@example.com")).status).toBe(200);
        expect((yield* hers.says("Whose email?")).said).toContain("Welcome Ana");
        expect((yield* his.says("Whose email?")).said).toContain("Welcome Bo");
        const bos = { used: true, connected: ["bo@example.com"], offeredFor: [] };
        expect(yield* his.offered).toEqual({ email: bos, calendar: bos, schedule: [], nook: [] });

        const refused = yield* his.says("Disconnect Ana's.");
        expect(refused.asks).toEqual([]);
        expect(refused.said).toContain("isn't connected. Connected: bo@example.com.");

        expect(savedBy(ben.folder)).not.toContain("GOCSPX");
        expect(savedBy(home.root)).not.toContain(client.secret);

        yield* hers.signIn("bo@example.com");
        const { asks } = yield* his.says("Disconnect Bo's.");
        expect(asks).toMatchObject([
          { from: { kind: "google", account: "bo@example.com", usedByOthers: true } },
        ]);
        const accepted = yield* his.ask(`/threads/main/asks/${asks[0].toolCallId}/disconnect`, {});
        expect(accepted.status).toBe(204);
        expect(yield* his.status).toMatchObject({ clientSaved: true, accounts: [] });
        expect(yield* hers.status).toMatchObject({
          accounts: ["ana@example.com", "bo@example.com"],
        });
      }),
    (home) => lumkinWith({ google: google(home) }),
  ),
);

it.live("offers what a connected account doesn't allow yet, without connecting it again", () =>
  twoPeople(
    ([ana], home) =>
      Effect.gen(function* () {
        const hers = yield* open(home, ana);
        const account = "ana@example.com";
        const known = { connected: [account], offeredFor: [] };

        yield* hers.ask("/connections/google/client", client);
        yield* hers.signIn(account, { already: [], refused: /gmail/ });
        yield* hers.says("Hi.");
        expect(yield* hers.offered).toMatchObject({
          email: known,
          calendar: { ...known, used: true },
        });
        expect(yield* hers.offered).not.toHaveProperty("email.used");

        yield* hers.signIn("bo@example.com", { already: [], refused: /calendar/ });
        yield* hers.says("Hi again.");
        expect(yield* hers.offered).toMatchObject({
          email: { connected: ["bo@example.com"], used: true },
          calendar: { connected: [account], used: true },
        });
      }),
    (home) => lumkinWith({ google: google(home) }),
  ),
);

it.live("brings a sign-in started in the app back to it, for the person who started it", () =>
  twoPeople(
    ([ana, ben], home) =>
      Effect.gen(function* () {
        const hers = yield* using(home, ana);
        const his = yield* using(home, ben);
        const finish = "/connections/google/finish";
        yield* hers.ask("/connections/google/client", client);

        const signIn = Effect.gen(function* () {
          const { location } = yield* hers.ask("/connections/google/start?app");
          const sentBack = yield* consent(location ?? "", "ana@example.com");
          const back = yield* hers.ask(`${finish}?${sentBack.toString()}`, undefined, "");

          expect(back.status).toBe(302);
          return new URL(back.location ?? "");
        });

        const first = yield* signIn;
        expect(first.href).toMatch(/^lumkin:\/\/google\?/);
        expect((yield* his.ask(`${finish}${first.search}`)).status).toBe(400);
        expect((yield* hers.ask(`${finish}${first.search}`)).status).toBe(200);
        expect((yield* hers.ask(`${finish}${first.search}`)).status).toBe(400);

        const { text } = yield* hers.ask("/connections/google");
        expect(JSON.parse(text)).toMatchObject({ accounts: ["ana@example.com"] });
      }),
    (home) => lumkinWith({ google: google(home) }),
  ),
);
