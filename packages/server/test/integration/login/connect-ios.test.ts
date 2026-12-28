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
      { type: "tool_call", name: "settings__connect_ios", arguments: { message: "Here you go." } },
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
        "/sign-in/ios/link",
        { response, thread: "main", toolCallId: call },
        cookie,
      );

      return { status, code: status === 200 ? new URL(JSON.parse(text).url).hash.slice(1) : "" };
    });
  const connect = (code: string) => page.ask("/sign-in/ios", { code }, "");

  return { model, page, toolCallId, linkAs, connect };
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
      yield* hers.page.ask(`/threads/main/asks/${hers.toolCallId}/decline`, {});
      expect((yield* hers.connect(code)).status).toBe(400);
      expect((yield* hers.linkAs(hers.page.cookie)).status).toBe(404);
    }),
  ),
);
