import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { newPasskeyLink } from "#login/links.ts";
import { calls, startEmulator } from "../emulator.ts";
import { type Home, inControl, type Person, twoPeople, using } from "../home.ts";
import { newPasskey } from "./passkey.ts";

const rules = [
  {
    id: "ask",
    match: { textContains: "Connect the app on my iPhone.", hasToolResult: false },
    reply: [
      { type: "tool_call", name: "settings__add_sign_in", arguments: { message: "Here you go." } },
    ],
  },
  { id: "otherwise", reply: [{ type: "text", text: "Done." }] },
];

const asking = Effect.fnUntraced(function* (home: Home, person: Person) {
  const model = yield* startEmulator(rules);
  const page = yield* using(home, person);
  const passkey = newPasskey(home.url);
  const challenge = (path: string, body: unknown) =>
    Effect.map(page.ask(path, body), ({ text }) => JSON.parse(text).challenge);

  const setup = yield* inControl(home, newPasskeyLink(new URL(home.url)));
  const token = new URL(setup).hash.slice(1);
  const response = passkey.register(yield* challenge("/setup/options", { token }));
  expect((yield* page.ask("/setup", { token, response })).status).toBe(204);

  yield* page.ask("/connections/openai", { url: `${model.url}/v1`, key: "test" });
  yield* page.send("Connect the app on my iPhone.");
  yield* page.settled(1);
  const [{ toolCallId }] = (yield* page.events).asks;

  const linkAs = (cookie: string, call = toolCallId) =>
    Effect.gen(function* () {
      const response = passkey.signIn(yield* challenge("/sign-in/options", {}));
      const { status, text } = yield* page.ask(
        "/sign-in/device/link",
        { response, thread: "main", toolCallId: call },
        cookie,
      );

      return { status, code: status === 200 ? new URL(JSON.parse(text).url).hash.slice(1) : "" };
    });
  const connect = (code: string) => page.ask("/sign-in/ios", { code }, "");
  const optionsFor = (code: string) => page.ask("/sign-in/device/options", { code }, "");
  const join = Effect.fnUntraced(function* (code: string, made = newPasskey(home.url)) {
    const { text } = yield* optionsFor(code);
    const response = made.register(JSON.parse(text).challenge);

    return yield* page.ask("/sign-in/device", { code, response }, "");
  });
  const signInWith = Effect.fnUntraced(function* (made: typeof passkey) {
    const response = made.signIn(yield* challenge("/sign-in/options", {}));

    return yield* page.ask("/sign-in", { response }, "");
  });
  const unconfirmed = Effect.map(page.ask("/sign-ins"), ({ text }) =>
    JSON.parse(text).find((signIn: { unconfirmed: boolean }) => signIn.unconfirmed),
  );

  return {
    model,
    page,
    passkey,
    toolCallId,
    linkAs,
    connect,
    optionsFor,
    join,
    signInWith,
    unconfirmed,
  };
});

it.live("connects one device with the newest code, as whoever used their passkey", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { model, page, linkAs, connect } = yield* asking(home, ana);
      const older = yield* linkAs(page.cookie);
      const newer = yield* linkAs(page.cookie);

      expect((yield* connect(older.code)).status).toBe(400);
      const connected = yield* connect(newer.code);
      expect(connected.status).toBe(200);
      const cookie = `__Host-lumkin_session=${JSON.parse(connected.text).session}`;
      const hers = yield* page.ask("/threads/main/events", undefined, cookie);
      expect(hers.text).toContain("Connect the app on my iPhone.");

      const told = yield* page.settled(2);
      expect(told.asks).toEqual([]);
      expect(
        told.events.find(({ type }: { type: string }) => type === "answered").data,
      ).toMatchObject({ answer: "connected", connected: { kind: "ios" } });
      expect(JSON.stringify(yield* calls(model.url))).not.toContain(newer.code);

      expect((yield* connect(newer.code)).status).toBe(400);
      expect((yield* linkAs(page.cookie)).status).toBe(404);
    }),
  ),
);

it.live("gives a code only for an open card, to its owner's passkey where they're signed in", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const hers = yield* asking(home, ana);
      const his = yield* using(home, ben);

      expect((yield* hers.linkAs("")).status).toBe(400);
      expect((yield* hers.linkAs(his.cookie)).status).toBe(400);
      expect((yield* hers.linkAs(hers.page.cookie, "call-other")).status).toBe(404);

      const { code } = yield* hers.linkAs(hers.page.cookie);
      expect((yield* hers.optionsFor(code)).status).toBe(200);
      yield* hers.page.ask(`/threads/main/asks/${hers.toolCallId}/decline`, {});
      expect((yield* hers.optionsFor(code)).status).toBe(403);
      expect((yield* hers.connect(code)).status).toBe(400);
      expect((yield* hers.linkAs(hers.page.cookie)).status).toBe(404);
    }),
  ),
);

it.live("adds a browser with a passkey of its own, next to the one they had", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { model, page, passkey, linkAs, optionsFor, join, signInWith, unconfirmed } =
        yield* asking(home, ana);
      const { code } = yield* linkAs(page.cookie);
      const made = newPasskey(home.url);

      const options = JSON.parse((yield* optionsFor(code)).text);
      expect(options.excludeCredentials.map(({ id }: { id: string }) => id)).toEqual([passkey.id]);

      const joined = yield* join(code, made);
      expect(joined.status).toBe(204);
      expect((yield* page.ask("/threads/main/events", undefined, joined.cookie)).text).toContain(
        "Connect the app on my iPhone.",
      );

      const told = yield* page.settled(2);
      expect(told.asks).toEqual([]);
      expect(
        told.events.find(({ type }: { type: string }) => type === "answered").data,
      ).toMatchObject({ answer: "connected", connected: { kind: "device" } });
      expect(JSON.stringify(yield* calls(model.url))).not.toContain(code);

      expect((yield* optionsFor(code)).status).toBe(403);
      expect((yield* page.ask(`/sign-ins/${(yield* unconfirmed).id}/confirm`, {})).status).toBe(
        204,
      );
      expect((yield* signInWith(passkey)).status).toBe(204);

      const again = yield* signInWith(made);
      expect(again.status).toBe(204);
      const { id } = yield* unconfirmed;
      expect((yield* page.ask(`/sign-ins/${id}`, undefined, page.cookie, "DELETE")).status).toBe(
        204,
      );
      expect((yield* signInWith(made)).status).toBe(204);
    }),
  ),
);

it.live("forgets a new device's passkey when they say it wasn't them", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { page, passkey, linkAs, join, signInWith, unconfirmed } = yield* asking(home, ana);
      const made = newPasskey(home.url);
      const joined = yield* join((yield* linkAs(page.cookie)).code, made);

      yield* page.ask("/sign-out", {}, joined.cookie);
      const back = yield* signInWith(made);
      expect(back.status).toBe(204);

      const { id } = yield* unconfirmed;
      expect((yield* page.ask(`/sign-ins/${id}`, undefined, page.cookie, "DELETE")).status).toBe(
        204,
      );
      expect((yield* page.ask("/sign-ins", undefined, back.cookie)).status).toBe(401);
      expect((yield* signInWith(made)).status).toBe(400);
      expect((yield* signInWith(passkey)).status).toBe(204);
    }),
  ),
);

it.live("lets one device use a code, and only with a passkey made for it", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { page, passkey, linkAs, optionsFor, join, connect, signInWith } = yield* asking(
        home,
        ana,
      );
      const { code } = yield* linkAs(page.cookie);
      const elsewhere = newPasskey("https://elsewhere.example.com");

      expect((yield* join(code, elsewhere)).status).toBe(400);
      expect((yield* page.ask("/sign-in/device/options", { code: "unknown" }, "")).status).toBe(
        403,
      );

      const made = [newPasskey(home.url), newPasskey(home.url)];
      const ready = yield* Effect.forEach(made, (each) =>
        Effect.map(optionsFor(code), ({ text }) => each.register(JSON.parse(text).challenge)),
      );
      const joined = yield* Effect.forEach(
        ready,
        (response) => page.ask("/sign-in/device", { code, response }, ""),
        { concurrency: "unbounded" },
      );
      expect(joined.map(({ status }) => status)).toEqual(expect.arrayContaining([204, 403]));
      expect((yield* connect(code)).status).toBe(400);

      const signedIn = yield* Effect.forEach(made, signInWith);
      expect(signedIn.map(({ status }) => status)).toEqual(
        joined.map(({ status }) => (status === 204 ? 204 : 400)),
      );
      expect((yield* signInWith(passkey)).status).toBe(204);
    }),
  ),
);

it.live("removes a passkey only when a different one they've confirmed says so", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const { page, passkey, linkAs, join, signInWith, unconfirmed } = yield* asking(home, ana);
      const his = yield* using(home, ben);
      const made = newPasskey(home.url);
      const joined = yield* join((yield* linkAs(page.cookie)).code, made);

      const listed = Effect.map(page.ask("/passkeys", undefined, joined.cookie), ({ text }) =>
        JSON.parse(text).map(({ id }: { id: string }) => id),
      );
      const remove = Effect.fnUntraced(function* (
        id: string,
        confirmedWith: typeof passkey,
        cookie = joined.cookie,
      ) {
        const { text } = yield* page.ask("/sign-in/options", {}, "");
        const response = confirmedWith.signIn(JSON.parse(text).challenge);

        return yield* page.ask("/passkeys/remove", { id, response }, cookie);
      });
      expect(yield* listed).toEqual([made.id, passkey.id]);

      expect((yield* remove(passkey.id, made)).status).toBe(400);
      yield* page.ask(`/sign-ins/${(yield* unconfirmed).id}/confirm`, {});

      expect((yield* remove(passkey.id, passkey)).status).toBe(400);
      expect((yield* remove(passkey.id, made, "")).status).toBe(400);
      expect((yield* remove(passkey.id, made, his.cookie)).status).toBe(400);
      expect((yield* remove("unknown", made)).status).toBe(404);
      expect((yield* listed).length).toBe(2);

      const back = yield* signInWith(passkey);
      const removed = yield* remove(passkey.id, made);
      expect(removed.status).toBe(200);
      expect(JSON.parse(removed.text).signedOut.length).toBeGreaterThan(0);
      expect(yield* listed).toEqual([made.id]);
      expect((yield* page.ask("/sign-ins", undefined, back.cookie)).status).toBe(401);
      expect((yield* page.ask("/sign-ins", undefined, joined.cookie)).status).toBe(200);

      expect((yield* signInWith(passkey)).status).toBe(400);
      expect((yield* remove(made.id, passkey)).status).toBe(400);
      expect((yield* signInWith(made)).status).toBe(204);
    }),
  ),
);
