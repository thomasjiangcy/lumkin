import { createHash, randomBytes } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { newPasskeyLink } from "#login/links.ts";
import { type Home, inControl, type Person, twoPeople, using } from "../home.ts";
import { newPasskey } from "./passkey.ts";

const newVerifier = () => randomBytes(32).toString("base64url");
const challengeOf = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

const connecting = Effect.fnUntraced(function* (home: Home, person: Person) {
  const page = yield* using(home, person);
  const passkey = newPasskey(home.url);
  const asked = (path: string, body: unknown) =>
    Effect.map(page.ask(path, body, ""), ({ text }) => JSON.parse(text).challenge);
  const setup = yield* inControl(home, newPasskeyLink(new URL(home.url)));
  const token = new URL(setup).hash.slice(1);
  const response = passkey.register(yield* asked("/setup/options", { token }));

  expect((yield* page.ask("/setup", { token, response }, "")).status).toBe(204);

  const approve = Effect.fnUntraced(function* (challenge: string, using = passkey) {
    const response = using.signIn(yield* asked("/sign-in/options", {}));
    const { status, text } = yield* page.ask("/sign-in/app/approve", { response, challenge }, "");

    return { status, code: status === 200 ? JSON.parse(text).code : "" };
  });
  const connect = (code: string, verifier: string) =>
    Effect.promise(async () => {
      const answer = await fetch(`${home.url}/sign-in/app`, {
        method: "POST",
        headers: {
          origin: home.url,
          "content-type": "application/json",
          "user-agent": "Lumkin (Macintosh) 0.32.0",
        },
        body: JSON.stringify({ code, verifier }),
      });
      const session = answer.status === 200 ? JSON.parse(await answer.text()).session : "";

      return { status: answer.status, cookie: `__Host-lumkin_session=${session}` };
    });

  return { page, approve, connect };
});

it.live("connects the app that asked, as whoever used their passkey, in a signed-out browser", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const { page, approve, connect } = yield* connecting(home, ana);
      const his = yield* using(home, ben);
      const verifier = newVerifier();
      const approved = yield* approve(challengeOf(verifier));

      expect(approved.status).toBe(200);
      const connected = yield* connect(approved.code, verifier);
      expect(connected.status).toBe(200);

      const signIns = (cookie: string) =>
        Effect.map(page.ask("/sign-ins", undefined, cookie), ({ text }) => JSON.parse(text));
      expect(yield* signIns(connected.cookie)).toContainEqual(
        expect.objectContaining({
          device: { app: "lumkin", system: "mac" },
          here: true,
          unconfirmed: false,
        }),
      );
      expect(yield* signIns(page.cookie)).toContainEqual(
        expect.objectContaining({
          device: { app: "lumkin", system: "mac" },
          here: false,
          unconfirmed: true,
        }),
      );
      expect(yield* signIns(his.cookie)).toHaveLength(1);
      expect((yield* connect(approved.code, verifier)).status).toBe(400);
    }),
  ),
);

it.live("gives nothing to an app that didn't ask, or without the passkey", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const { page, approve, connect } = yield* connecting(home, ana);
      const verifier = newVerifier();
      const { code } = yield* approve(challengeOf(verifier));

      expect((yield* connect(code, newVerifier())).status).toBe(400);
      expect((yield* connect(code, verifier)).status).toBe(400);
      expect((yield* connect(newVerifier(), verifier)).status).toBe(400);
      expect((yield* approve(challengeOf(verifier), newPasskey(home.url))).status).toBe(400);
      expect((yield* approve("")).status).toBe(400);

      const { text } = yield* page.ask("/sign-ins", undefined);
      expect(JSON.parse(text)).toHaveLength(2);
    }),
  ),
);
