import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { Control } from "#control/control.ts";
import { memberCalled } from "#control/members.ts";
import { addingLinkFor, hashOf, newPasskeyLink } from "#login/links.ts";
import { type Home, inControl, twoPeople, using } from "../home.ts";
import { newPasskey } from "./passkey.ts";

const tokenIn = (link: string) => new URL(link).hash.slice(1);

const setUp = Effect.fnUntraced(function* (
  home: Home,
  page: Effect.Success<ReturnType<typeof using>>,
) {
  const made = newPasskey(home.url);
  const token = tokenIn(yield* inControl(home, newPasskeyLink(new URL(home.url))));
  const { text } = yield* page.ask("/setup/options", { token });
  const response = made.register(JSON.parse(text).challenge);
  expect((yield* page.ask("/setup", { token, response })).status).toBe(204);

  return made;
});

it.live("signs someone back in with a new passkey, which can remove the lost one", () =>
  twoPeople(([ana], home) =>
    Effect.gen(function* () {
      const page = yield* using(home, ana);
      const lost = yield* setUp(home, page);
      const challenge = (path: string, body: unknown) =>
        Effect.map(page.ask(path, body, ""), ({ text }) => JSON.parse(text).challenge);
      const linkFor = Effect.map(
        inControl(home, addingLinkFor(new URL(home.url), ana.id)),
        tokenIn,
      );

      const older = yield* linkFor;
      const code = yield* linkFor;
      expect((yield* page.ask("/sign-in/device/options", { code: older }, "")).status).toBe(403);
      expect((yield* page.ask("/setup/options", { token: code }, "")).status).toBe(403);

      const made = newPasskey(home.url);
      const response = made.register(yield* challenge("/sign-in/device/options", { code }));
      const joined = yield* page.ask("/sign-in/device", { code, response }, "");
      expect(joined.status).toBe(204);
      expect((yield* page.ask("/sign-in/device/options", { code }, "")).status).toBe(403);

      const signIns = JSON.parse((yield* page.ask("/sign-ins")).text);
      expect(
        signIns.filter(({ unconfirmed }: { unconfirmed: boolean }) => unconfirmed),
      ).toHaveLength(1);

      const confirmation = made.signIn(yield* challenge("/sign-in/options", {}));
      const removed = yield* page.ask(
        "/passkeys/remove",
        { id: lost.id, response: confirmation },
        joined.cookie,
      );
      expect(removed.status).toBe(200);
      const tried = lost.signIn(yield* challenge("/sign-in/options", {}));
      expect((yield* page.ask("/sign-in", { response: tried }, "")).status).toBe(400);
    }),
  ),
);

it.live("lets nobody remove another person's passkey with their own", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const page = yield* using(home, ana);
      const hers = yield* setUp(home, page);
      const challenge = (path: string, body: unknown) =>
        Effect.map(page.ask(path, body, ""), ({ text }) => JSON.parse(text).challenge);

      const code = tokenIn(yield* inControl(home, addingLinkFor(new URL(home.url), ben.id)));
      const his = newPasskey(home.url);
      const made = his.register(yield* challenge("/sign-in/device/options", { code }));
      const joined = yield* page.ask("/sign-in/device", { code, response: made }, "");
      expect(joined.status).toBe(204);
      const listed = JSON.parse((yield* page.ask("/passkeys", undefined, joined.cookie)).text);
      expect(listed.map(({ id }: { id: string }) => id)).toEqual([his.id]);

      const response = his.signIn(yield* challenge("/sign-in/options", {}));
      const refused = yield* page.ask("/passkeys/remove", { id: hers.id, response }, joined.cookie);
      expect(refused.status).toBe(404);
      const signedIn = hers.signIn(yield* challenge("/sign-in/options", {}));
      expect((yield* page.ask("/sign-in", { response: signedIn }, "")).status).toBe(204);
    }),
  ),
);

it.live("makes a link that ends after 15 minutes, and none before Lumkin is set up", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const page = yield* using(home, ana);
      const link = inControl(home, addingLinkFor(new URL(home.url), ben.id));
      expect((yield* Effect.flip(link)).message).toContain("lumkin init");

      yield* setUp(home, page);
      const code = tokenIn(yield* link);
      const options = Effect.map(
        page.ask("/sign-in/device/options", { code }, ""),
        ({ status }) => status,
      );
      expect(yield* options).toBe(200);
      yield* inControl(
        home,
        Effect.flatMap(
          Control,
          (control) => control`
            update passkey_links set expires_at = expires_at - 900000
            where token_hash = ${hashOf(code)}
          `,
        ),
      );
      expect(yield* options).toBe(403);
    }),
  ),
);

it.live("finds people by name, and says so when it can't tell who is meant", () =>
  twoPeople(([ana, ben], home) =>
    Effect.gen(function* () {
      const call = (id: string, name: string) =>
        inControl(
          home,
          Effect.flatMap(
            Control,
            (control) => control`update members set name = ${name} where id = ${id}`,
          ),
        );
      yield* call(ana.id, "Ana");
      yield* call(ben.id, "Ben");

      expect(yield* inControl(home, memberCalled("ben "))).toBe(ben.id);
      expect((yield* Effect.flip(inControl(home, memberCalled("Cleo")))).message).toBe(
        "Lumkin doesn't know anyone called Cleo. It knows Ana, Ben.",
      );
      yield* call(ana.id, "Ben");
      expect((yield* Effect.flip(inControl(home, memberCalled("Ben")))).message).toContain(
        "more than one person",
      );
    }),
  ),
);
